import {
  App,
  ButtonComponent,
  Component,
  ExtraButtonComponent,
  type HoverParent,
  type HoverPopover,
  Keymap,
  type KeymapEventHandler,
  MarkdownRenderer,
  Notice,
  type Scope,
  setIcon,
  setTooltip,
  type WorkspaceLeaf
} from 'obsidian'
import type PMPlugin from '#main'
import {
  type ConflictChoice,
  type Project,
  type Task,
  type TaskModule,
  DEFAULT_TASK_LAYOUT,
  TASK_MODULES,
  collectAllAssignees,
  formatDateShort,
  makeTask,
  findParentId,
  findTaskById,
  mergeEdits,
  ReadableError,
  flattenTasks,
  getDefaultStatusId,
  getDefaultPriorityId,
  getPriorityConfig,
  t,
  today
} from '@dotpm/core'
import { distributeTask, NotesChangedError, TaskFileNameConflictError } from '#store'
import { type CrumbAncestor, renderBreadcrumb, safeAsync, showMenuBelow } from '@dotpm/ui'
import { saveShortcutLabel } from '../utils'
import { confirmDeleteTasks } from '#ui/confirmDelete'
import { openTaskByPath } from '#ui/ModalFactory'
import { resolveEditConflicts } from './EditConflictModal'
import { renderUpButton, taskCrumbs } from '#ui/pageNav'
import { renderPersonPicker } from '#ui/PersonPicker'
import { inheritedDue, renderTaskFormFields } from './TaskFormFields'
import { openDistributionSync } from './DistributionModal'
import { renderRepeatPanel } from './RepeatPanel'
import { renderTimeTrackingPanel } from './TimeTrackingPanel'
import { renderSubtasksPanel } from './SubtasksPanel'
import { NoteLinkSuggest } from './NoteLinkSuggest'
import { handleMarkdownLinks } from '#ui/markdownLinks'
import { PluginMenu } from '#ui/PluginMenu'

/** What the editor needs from whatever surface hosts it: a modal, a tab. */
export interface TaskEditorHost {
  surface: 'modal' | 'tab'
  close: () => void
  /** Keymap scope the save shortcut is registered on. */
  scope: Scope
  /** The tab the editor fills, for links that stay in it. */
  leaf?: WorkspaceLeaf
  /** Room at both ends of the header for what the host adds, given anew with every render. */
  onHeader?: (start: HTMLElement, end: HTMLElement) => void
}

const MAX_RETRIES = 2

const differ = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size !== b.size || [...a].some((entry) => !b.has(entry))

/** The reader went back to the editor instead of choosing between two edits. Nothing was written. */
class SaveStoppedError extends Error {}

/** The task isn't in its project any more. */
class TaskGoneError extends Error {}

export class TaskEditor implements HoverParent {
  hoverPopover: HoverPopover | null = null
  private task: Task
  /** The task as it was when the editor opened, to diff against on save. */
  private original: Task
  private isNew: boolean
  /** A subtask goes where the task above it is, and a task already written is moved from its menu. */
  private choosesProject = false
  private originalParentId: string | null
  private cancelled = false
  private saved = false
  /** Set once the editor is on its way out and can't be returned to. */
  private closing = false
  private persistPromise: Promise<void> | null = null
  /**
   * Subtasks taken off that have a note, with what is to become of it when the editor saves.
   * A subtask merely missing from the draft is never taken for one to delete.
   */
  private removed = new Map<string, { task: Task; signature: string | null }>()
  private noteSuggest: NoteLinkSuggest | null = null
  private descResizeObserver: ResizeObserver | null = null
  private shownExtras = new Set<string>()
  /** Adds a subtask typed in without Enter, so saving doesn't lose it. */
  private addTypedSubtask: (() => void) | null = null
  /** Tasks waiting for this one, as they were and as edited. */
  private readonly originalBlocks: ReadonlySet<string>
  private readonly blocks: Set<string>
  /** The projects the task is handed down to, by path, as they were and as edited. */
  private readonly originalTargets: ReadonlySet<string>
  private readonly targets: Set<string>
  private saveKeyHandler: KeymapEventHandler | null = null
  private containerEl: HTMLElement | null = null
  private titleInput: HTMLTextAreaElement | null = null

  constructor(
    private app: App,
    private plugin: PMPlugin,
    private project: Project,
    task: Task | null,
    private parentId: string | null,
    private onSave: (task: Task, project: Project) => void | Promise<void>,
    private host: TaskEditorHost,
    defaults?: Partial<Task>
  ) {
    if (task) {
      this.task = JSON.parse(JSON.stringify(task)) as Task
      this.isNew = false
      if (parentId == null) {
        const flat = flattenTasks(project.tasks)
        const entry = flat.find((f) => f.task.id === task.id)
        this.parentId = entry?.parentId ?? null
      }
    } else {
      const config = plugin.store.configFor(project)
      this.task = makeTask({
        status: getDefaultStatusId(config.statuses),
        priority: getDefaultPriorityId(config.priorities),
        type: parentId ? 'subtask' : 'task',
        // A subtask without a finish date goes by the one of the task above it.
        due: parentId ? '' : today().toString(),
        ...defaults
      })
      this.isNew = true
      this.choosesProject = !parentId
    }
    this.original = JSON.parse(JSON.stringify(this.task)) as Task
    this.originalParentId = this.parentId
    this.originalBlocks = new Set(plugin.index.dependents(this.task.id).map((ref) => ref.id))
    this.blocks = new Set(this.originalBlocks)
    this.originalTargets = new Set(plugin.index.copiesOf(this.task.id).flatMap(({ projectPath }) => projectPath ?? []))
    this.targets = new Set(this.originalTargets)
  }

  /** Another project for a new task, which keeps all that was filled in but what only the old one knows. */
  private async setProject(path: string): Promise<void> {
    const project = await this.plugin.store.loadProjectByPath(path)
    if (!project || project === this.project || !this.containerEl) return
    this.project = project
    this.parentId = null
    this.targets.clear()
    if (this.task.type === 'subtask') this.task.type = 'task'
    const { statuses, priorities, customFields } = this.plugin.store.configFor(project)
    if (!statuses.some(({ id }) => id === this.task.status)) this.task.status = getDefaultStatusId(statuses)
    if (!priorities.some(({ id }) => id === this.task.priority)) this.task.priority = getDefaultPriorityId(priorities)
    const known = new Set(customFields.map(({ id }) => id))
    this.task.customFields = Object.fromEntries(Object.entries(this.task.customFields).filter(([id]) => known.has(id)))
    this.render()
  }

  get title(): string {
    return this.task.title
  }

  mount(container: HTMLElement): void {
    this.containerEl = container
    this.render()
    this.focusTitle()
  }

  private focusTitle(): void {
    window.setTimeout(() => {
      const input = this.titleInput
      if (!input) return
      input.focus()
      if (this.isNew) input.select()
    }, 0)
  }

  handleClose(): void {
    if (
      this.plugin.settings.saveTaskOnClose &&
      !this.isNew &&
      !this.cancelled &&
      !this.saved &&
      this.task.title.trim()
    ) {
      const conflict = this.plugin.store.findTaskFileConflict(this.project, this.task)
      if (conflict) {
        new Notice(t('taskEditor.notSavedConflict', { name: conflict.fileName }))
      } else {
        this.closing = true
        void this.persistOnClose()
      }
    }
    if (this.saveKeyHandler) {
      this.host.scope.unregister(this.saveKeyHandler)
      this.saveKeyHandler = null
    }
    this.noteSuggest?.destroy()
    this.noteSuggest = null
    this.descResizeObserver?.disconnect()
    this.descResizeObserver = null
    this.containerEl?.empty()
  }

  /** The editor is gone by now, so whatever stops the save has to say so by itself. */
  private async persistOnClose(): Promise<void> {
    try {
      await this.persistTask()
    } catch (err) {
      if (!(err instanceof TaskGoneError)) console.error('[PM]', err)
      const key = err instanceof TaskGoneError ? 'taskEditor.goneClosed' : 'taskEditor.closeFailed'
      const why = err instanceof ReadableError ? ` ${err.message}` : ''
      new Notice(t(key, { title: this.task.title }) + why, 10_000)
    }
  }

  private persistTask(): Promise<void> {
    if (this.persistPromise) return this.persistPromise
    const p = (async () => {
      try {
        await this.runPersist()
      } catch (err) {
        this.persistPromise = null
        throw err
      }
    })()
    this.persistPromise = p
    return p
  }

  private async insertAttachments(
    descArea: HTMLTextAreaElement,
    items: { blob: Blob; name: string }[],
    autoResize: () => void
  ): Promise<void> {
    for (const { blob, name } of items) {
      try {
        const buffer = await blob.arrayBuffer()
        const file = await this.plugin.store.saveTaskAttachment(this.project, this.task, name, buffer)
        const snippet = `![[${file.name}]]`
        descArea.setRangeText(snippet, descArea.selectionStart, descArea.selectionEnd, 'end')
        this.task.description = descArea.value
        autoResize()
      } catch (err) {
        console.error('Failed to save attachment', err)
        new Notice(t('taskEditor.attachmentFailed'))
      }
    }
  }

  /**
   * Only what changed. The editor works on a copy taken when it opened, so the edits are
   * carried over to the task as it is now. Where both were changed, the reader decides.
   */
  private async changedFields(): Promise<Partial<Task>> {
    let choice: ConflictChoice | null = null
    let shown = ''
    for (;;) {
      const { store } = this.plugin
      await store.catchUp(this.project, [this.task.id])
      const live = findTaskById(this.project, this.task.id)
      if (!live) throw new TaskGoneError()
      await store.loadTaskBody(live)
      const deleting = [...this.removed].filter(([, { signature }]) => signature !== null).map(([id]) => id)
      for (const { task } of flattenTasks(live.subtasks.filter(({ id }) => deleting.includes(id)))) {
        await store.loadTaskBody(task)
      }
      // One that only leaves its parent is moved afterwards, with what was typed into it here.
      const leaving = [...this.removed.values()].filter(({ signature }) => signature === null).map(({ task }) => task)
      const draft = leaving.length ? { ...this.task, subtasks: [...this.task.subtasks, ...leaving] } : this.task
      const { patch, conflicts } = mergeEdits(this.original, draft, live, choice ?? 'mine')
      const listed = JSON.stringify(conflicts)
      if (!conflicts.length || (choice && listed === shown)) return patch
      const config = this.plugin.store.configFor(this.project)
      choice = await resolveEditConflicts(this.app, conflicts, config, !this.closing)
      if (!choice && !this.closing) throw new SaveStoppedError()
      choice ??= 'theirs'
      shown = listed
    }
  }

  /** Asks how a subtask that has a note is to leave this task. Nothing is written until the save. */
  private removeSubtask(sub: Task, anchor: HTMLElement, redraw: () => void): void {
    const take = (signature: string | null): void => {
      this.removed.set(sub.id, { task: sub, signature })
      this.task.subtasks = this.task.subtasks.filter(({ id }) => id !== sub.id)
      redraw()
    }
    const menu = new PluginMenu()
    menu.addItem((item) =>
      item
        .setTitle(t('subtasks.detach'))
        .setIcon('corner-left-up')
        .onClick(() => take(null))
    )
    menu.addItem((item) =>
      item
        .setTitle(t('subtasks.delete'))
        .setIcon('trash-2')
        .setWarning(true)
        .onClick(
          safeAsync(async () => {
            const agreed = await confirmDeleteTasks(this.plugin, [{ project: this.project, taskIds: [sub.id] }])
            if (agreed) take(agreed[0])
          })
        )
    )
    showMenuBelow(menu, anchor, 'right')
  }

  private pendingRemovals(): { text: string; undo: () => void }[] {
    return [...this.removed].map(([id, { task, signature }]) => ({
      text: t(signature === null ? 'subtasks.willDetach' : 'subtasks.willDelete', { title: task.title }),
      undo: () => {
        this.removed.delete(id)
        this.task.subtasks = [...this.task.subtasks, task]
      }
    }))
  }

  /**
   * Deletes the subtasks taken off for that, where they still are what was agreed to; one that
   * isn't is asked about again. `kept` are those the reader left standing over a later change.
   */
  private async deleteRemoved(kept: ReadonlySet<string>): Promise<void> {
    const { store } = this.plugin
    const going = [...this.removed].filter(
      ([id, { signature }]) => signature !== null && !kept.has(id) && findParentId(this.project, id) === this.task.id
    )
    // All of them are looked at before the first is deleted.
    for (const [id, entry] of going) {
      if ((await store.deletionScope(this.project, [id])).signature === entry.signature) continue
      new Notice(t('subtasks.changedSince', { title: entry.task.title }), 10_000)
      const agreed = await confirmDeleteTasks(this.plugin, [{ project: this.project, taskIds: [id] }])
      if (agreed) entry.signature = agreed[0]
      else if (this.closing) this.removed.delete(id)
      else throw new SaveStoppedError()
    }
    for (const [id, entry] of going) {
      if (this.removed.has(id)) await store.deleteTask(this.project, id, entry.signature ?? undefined)
    }
  }

  /** Writes what was edited, on top of whatever the notes say by the time each is written. */
  private async writeEdits(): Promise<void> {
    const { store } = this.plugin
    const patch = await this.changedFields()
    const kept = new Set(patch.subtasks?.map(({ id }) => id))
    await this.deleteRemoved(kept)
    if (Object.keys(patch).length > 0) {
      const unlinked = new Set([...this.originalTargets].filter((path) => !this.targets.has(path)))
      await store.updateTask(this.project, this.task.id, patch, unlinked)
    }
    for (const [id, { signature }] of this.removed) {
      if (signature === null && findParentId(this.project, id) === this.task.id) {
        await store.moveTask(this.project, id, null)
      }
    }
  }

  private async runPersist(): Promise<void> {
    this.addTypedSubtask?.()
    if (this.isNew) {
      await this.plugin.store.insertTask(this.project, this.task, this.parentId)
      this.plugin.lastTaskProject = this.project.filePath
    } else {
      const moved = this.parentId !== this.originalParentId
      if (moved) await this.checkParent()
      const relinked = differ(this.blocks, this.originalBlocks) || differ(this.targets, this.originalTargets)
      const edited = JSON.stringify(this.task) !== JSON.stringify(this.original)
      if (!edited && !moved && !relinked) return
      for (let again = 0; ; again++) {
        try {
          await this.writeEdits()
          break
        } catch (err) {
          // Changed again between the look and the write: looked at anew, so the reader decides there too.
          if (!(err instanceof NotesChangedError) || again === MAX_RETRIES) throw err
        }
      }
      if (moved) await this.plugin.store.moveTask(this.project, this.task.id, this.parentId)
    }
    await this.plugin.store.scheduleAfterChange(this.project, this.task.id)
    await this.saveBlocks()
    await this.saveTargets()
    await this.onSave(this.task, this.project)
  }

  /** Put under another task elsewhere and here as well: said once, and saving again goes by what is picked here. */
  private async checkParent(): Promise<void> {
    await this.plugin.store.catchUp(this.project, [this.task.id])
    if (!findTaskById(this.project, this.task.id)) throw new TaskGoneError()
    const now = findParentId(this.project, this.task.id)
    if (now === this.originalParentId || now === this.parentId) return
    this.originalParentId = now
    const title = now ? (findTaskById(this.project, now)?.title ?? '') : t('taskView.topLevel')
    throw new ReadableError(t('taskEditor.movedElsewhere', { title }))
  }

  /** Writes the other side of the dependencies, into the notes of the tasks that wait, in whichever project. */
  private async saveBlocks(): Promise<void> {
    const { index, store } = this.plugin
    for (const id of [...this.blocks, ...this.originalBlocks]) {
      const added = this.blocks.has(id)
      if (added === this.originalBlocks.has(id)) continue
      const path = index.task(id)?.projectPath
      const owner = this.project.taskIndex.has(id) ? this.project : path ? await store.loadProjectByPath(path) : null
      const waiting = owner && findTaskById(owner, id)
      if (!owner || !waiting) continue
      const others = waiting.dependencies.filter((other) => other !== this.task.id)
      await store.updateTask(owner, id, { dependencies: added ? [...others, this.task.id] : others })
      if (added) await store.scheduleAfterChange(owner, id)
    }
  }

  /** Hands the task down to the sub-projects added, and lets go of it in those taken off. */
  private async saveTargets(): Promise<void> {
    const { index, store } = this.plugin
    const dropped = index
      .copiesOf(this.task.id)
      .filter(
        ({ projectPath }) => projectPath && this.originalTargets.has(projectPath) && !this.targets.has(projectPath)
      )
    await store.detachCopies(dropped)
    const added = [...this.targets].filter((path) => !this.originalTargets.has(path))
    const source = findTaskById(this.project, this.task.id)
    if (!added.length || !source) return
    const refused = await distributeTask({ store, index }, this.project, source, added)
    if (!refused.length) return
    const names = refused.map(({ title }) => title).join(t('milestone.separator'))
    new Notice(t('distribution.refused', { names }))
  }

  /** What the sub-projects get is the task as saved, so the edits are kept first. */
  private async syncCopies(): Promise<void> {
    if (!this.task.title.trim()) return
    await this.persistTask()
    this.saved = true
    this.host.close()
    const source = findTaskById(this.project, this.task.id)
    if (source) await openDistributionSync(this.plugin, source)
  }

  /**
   * Follows a link out of the editor. A modal closes first so it isn't left covering the note,
   * and its edits are kept or dropped by the save-on-close setting; a link opened in a new tab
   * leaves it open and the page it covers stays active, so the new tab opens in the background.
   */
  private async openNote(link: string, event?: MouseEvent): Promise<void> {
    const paneType = event ? Keymap.isModEvent(event) : false
    const modal = this.host.surface === 'modal'
    if (modal && !paneType) this.leave()
    const covered = modal && paneType ? this.app.workspace.getMostRecentLeaf() : null
    const sourcePath = this.task.filePath || this.project.filePath || ''
    await this.app.workspace.openLinkText(link, sourcePath, paneType)
    if (covered) this.app.workspace.setActiveLeaf(covered, { focus: false })
  }

  /** A dependency leads to that task's editor, not to the markdown behind it. */
  private openLinkedTask(filePath: string): void {
    this.leave()
    void openTaskByPath(this.plugin, filePath)
  }

  /** Home, the projects and the tasks above this one. A modal closes on the way, so as not to cover the page. */
  private levelsAbove(): CrumbAncestor[] {
    const { leaf } = this.host
    const openTask = (path: string, newTab: boolean): void => {
      if (leaf) void this.plugin.router.openTask({ filePath: path }, newTab ? 'tab' : leaf)
      else void openTaskByPath(this.plugin, path)
    }
    return taskCrumbs(this.plugin, this.project, this.parentId, openTask, leaf).map((level) => ({
      ...level,
      onOpen: (newTab) => {
        if (!leaf) this.leave()
        level.onOpen(newTab)
      }
    }))
  }

  private leave(): void {
    this.saved = false
    this.cancelled = false
    this.host.close()
  }

  private openOverflowMenu(anchorEl: HTMLElement): void {
    const menu = new PluginMenu()
    if (this.task.filePath) {
      const filePath = this.task.filePath
      if (this.host.surface === 'modal') {
        menu.addItem((item) =>
          item
            .setTitle(t('taskEditor.openInTab'))
            .setIcon('maximize-2')
            .onClick(
              // Moving the editor is not cancelling it, so the edits go with it.
              safeAsync(async () => {
                await this.persistTask()
                this.saved = true
                this.host.close()
                await this.plugin.router.openTask({ filePath })
              })
            )
        )
      }
      menu.addItem((item) =>
        item
          .setTitle(t('taskEditor.openAsNote'))
          .setIcon('file-text')
          .onClick(() => {
            this.saved = false
            this.cancelled = false
            this.host.close()
            void this.plugin.openAsMarkdown(filePath)
          })
      )
      menu.addSeparator()
    }
    if (this.task.archived) {
      menu.addItem((item) =>
        item
          .setTitle(t('common.unarchive'))
          .setIcon('archive-restore')
          .onClick(
            safeAsync(async () => {
              await this.plugin.store.unarchiveTask(this.project, this.task.id)
              new Notice(t('task.unarchived'))
              await this.onSave(this.task, this.project)
              this.cancelled = true
              this.host.close()
            })
          )
      )
    } else {
      menu.addItem((item) =>
        item
          .setTitle(t('common.archive'))
          .setIcon('archive')
          .onClick(
            safeAsync(async () => {
              await this.plugin.store.archiveTask(this.project, this.task.id)
              new Notice(t('task.archived'))
              await this.onSave(this.task, this.project)
              this.cancelled = true
              this.host.close()
            })
          )
      )
    }
    menu.addItem((item) =>
      item
        .setTitle(t('common.delete'))
        .setIcon('trash-2')
        .setWarning(true)
        .onClick(
          safeAsync(async () => {
            const agreed = await confirmDeleteTasks(this.plugin, [{ project: this.project, taskIds: [this.task.id] }])
            if (agreed) {
              await this.plugin.store.deleteTask(this.project, this.task.id, agreed[0])
              await this.onSave(this.task, this.project)
              this.cancelled = true
              this.host.close()
            }
          })
        )
    )
    const rect = anchorEl.getBoundingClientRect()
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 })
  }

  private renderDescription(body: HTMLElement): void {
    const descSection = body.createDiv('pm-modal-section pm-modal-desc-section')
    descSection.createEl('h4', { text: t('common.description'), cls: 'pm-modal-section-title' })

    const descPreview = descSection.createDiv('pm-modal-desc-preview')
    const descArea = descSection.createEl('textarea', { cls: 'pm-modal-description' })
    descArea.placeholder = t('taskEditor.descriptionPlaceholder')
    descArea.value = this.task.description

    const autoResize = () => {
      const saved: [HTMLElement, number][] = []
      let ancestor = descArea.parentElement
      while (ancestor) {
        if (ancestor.scrollTop > 0) saved.push([ancestor, ancestor.scrollTop])
        ancestor = ancestor.parentElement
      }
      descArea.setCssProps({ '--desc-height': 'auto' })
      const borders = descArea.offsetHeight - descArea.clientHeight
      descArea.setCssProps({ '--desc-height': descArea.scrollHeight + borders + 'px' })
      for (const [el, top] of saved) el.scrollTop = top
    }

    let measuredWidth = 0
    this.descResizeObserver?.disconnect()
    this.descResizeObserver = new ResizeObserver(() => {
      if (descArea.clientWidth === measuredWidth) return
      measuredWidth = descArea.clientWidth
      if (!descArea.classList.contains('pm-hidden')) autoResize()
    })
    this.descResizeObserver.observe(descArea)

    const hasContent = () => this.task.description.trim().length > 0
    const sourcePath = this.task.filePath || this.project.filePath || ''

    let descComp = new Component()
    descComp.load()

    const toggleCheckbox = (index: number) => {
      let count = 0
      this.task.description = this.task.description.replace(
        /^([ \t]*[-*+] \[)([ x])(\])/gm,
        (match, pre, state, post) => {
          if (count++ === index) return pre + (state === ' ' ? 'x' : ' ') + post
          return match
        }
      )
      descArea.value = this.task.description
      void renderPreview()
    }

    const attachCheckboxListeners = () => {
      descPreview.querySelectorAll('input[type="checkbox"]').forEach((el, i) => {
        const cb = el as HTMLInputElement
        cb.removeAttribute('disabled')
        cb.addEventListener('click', (e) => {
          e.preventDefault()
          toggleCheckbox(i)
        })
      })
    }

    const renderPreview = async () => {
      descComp.unload()
      descComp = new Component()
      descComp.load()
      descPreview.empty()
      await MarkdownRenderer.render(this.app, this.task.description, descPreview, sourcePath, descComp)
      attachCheckboxListeners()
    }

    const showEdit = (caret?: number) => {
      descPreview.classList.add('pm-hidden')
      descArea.classList.remove('pm-hidden')
      descArea.value = this.task.description
      window.setTimeout(() => {
        autoResize()
        descArea.focus()
        if (caret !== undefined) descArea.setSelectionRange(caret, caret)
      }, 0)
    }

    const showPreview = () => {
      if (!hasContent()) return
      void renderPreview()
      descArea.classList.add('pm-hidden')
      descPreview.classList.remove('pm-hidden')
    }

    descArea.addEventListener('input', () => {
      this.task.description = descArea.value
      autoResize()
    })
    descArea.addEventListener('blur', () => showPreview())

    descArea.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items
      if (!items) return
      const attachments: { blob: Blob; name: string }[] = []
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-')
            const sub = (item.type.split('/')[1] || 'png').split('+')[0]
            const ext = sub === 'jpeg' ? 'jpg' : sub
            attachments.push({ blob: file, name: `Pasted-${stamp}.${ext}` })
          }
        }
      }
      if (attachments.length === 0) return
      e.preventDefault()
      void this.insertAttachments(descArea, attachments, autoResize)
    })

    descSection.addEventListener('dragover', (e) => {
      if (!e.dataTransfer) return
      if (!Array.from(e.dataTransfer.types).includes('Files')) return
      e.preventDefault()
    })

    descSection.addEventListener('drop', (e) => {
      const files = e.dataTransfer?.files
      if (!files || files.length === 0) return
      e.preventDefault()
      if (descArea.classList.contains('pm-hidden')) {
        showEdit()
        descArea.selectionStart = descArea.selectionEnd = descArea.value.length
      }
      const attachments = Array.from(files).map((f) => ({ blob: f, name: f.name }))
      void this.insertAttachments(descArea, attachments, autoResize)
    })

    this.noteSuggest?.destroy()
    this.noteSuggest = new NoteLinkSuggest(this.app, descArea, (newValue) => {
      this.task.description = newValue
      autoResize()
    })
    this.noteSuggest.attach(descSection)

    // Walk rendered text and markdown source in step, skipping source characters that
    // produced no output, so a caret in the preview lands past the syntax around it.
    const sourceOffsetOf = (renderedIndex: number) => {
      const rendered = descPreview.textContent || ''
      const src = this.task.description
      const plain = (c: string) => (/\s/.test(c) ? ' ' : c)
      let cursor = 0
      for (let i = 0; i < renderedIndex && i < rendered.length; i++) {
        const ch = plain(rendered[i])
        while (cursor < src.length && plain(src[cursor]) !== ch) cursor++
        cursor++
      }
      return Math.min(cursor, src.length)
    }

    const clickedSourceOffset = (e: MouseEvent) => {
      const doc = descPreview.ownerDocument
      const caret = doc.caretPositionFromPoint?.(e.clientX, e.clientY)
      const node = caret?.offsetNode
      if (!node || node.nodeType !== Node.TEXT_NODE || !descPreview.contains(node)) return undefined
      const walker = doc.createTreeWalker(descPreview, NodeFilter.SHOW_TEXT)
      let rendered = 0
      let current = walker.nextNode()
      while (current && current !== node) {
        rendered += (current.textContent || '').length
        current = walker.nextNode()
      }
      return current ? sourceOffsetOf(rendered + caret.offset) : undefined
    }

    handleMarkdownLinks(descPreview, {
      app: this.app,
      sourcePath,
      hoverParent: this.host.surface === 'tab' ? this : undefined,
      open: (linktext, event) => this.openNote(linktext, event)
    })
    descPreview.addEventListener('click', (e) => {
      const target = e.target as HTMLElement
      if (target.instanceOf(HTMLInputElement) && target.type === 'checkbox') return

      if (target.closest('a') || target.instanceOf(HTMLImageElement)) return

      const selection = activeWindow.getSelection()
      if (selection && !selection.isCollapsed && descPreview.contains(selection.anchorNode)) return

      showEdit(clickedSourceOffset(e))
    })

    if (hasContent()) {
      descArea.classList.add('pm-hidden')
      void renderPreview()
    } else {
      descPreview.classList.add('pm-hidden')
      window.setTimeout(autoResize, 0)
    }
  }

  private render(): void {
    const contentEl = this.containerEl
    if (!contentEl) return
    this.addTypedSubtask?.()
    this.addTypedSubtask = null
    contentEl.empty()

    const header = contentEl.createDiv('pm-te-header')
    const prio = getPriorityConfig(this.plugin.store.configFor(this.project).priorities, this.task.priority)
    if (prio?.color) header.setCssProps({ '--pm-accent-strip': prio.color })
    const above = this.levelsAbove()
    const start = header.createDiv('pm-te-header-start')
    renderUpButton(start, above)
    const crumbs = renderBreadcrumb(header, {
      ancestors: above,
      title: this.isNew ? t('taskView.newTask') : this.original.title,
      foldLabel: t('header.parentProjects')
    })
    const idEl = crumbs.createSpan({ cls: 'pm-te-crumb-id pm-te-copyable', text: this.task.id })
    setTooltip(idEl, t('taskEditor.copyId'))
    idEl.addEventListener(
      'click',
      safeAsync(async () => {
        await navigator.clipboard.writeText(this.task.id)
        new Notice(t('taskEditor.copiedId'))
      })
    )

    header.createDiv('pm-te-header-spacer')

    if (!this.isNew) {
      const moreBtn = new ExtraButtonComponent(header)
        .setIcon('more-horizontal')
        .setTooltip(t('taskEditor.moreActions'))
      moreBtn.extraSettingsEl.addClass('pm-te-header-btn')
      moreBtn.onClick(() => this.openOverflowMenu(moreBtn.extraSettingsEl))
    }
    const closeBtn = new ExtraButtonComponent(header).setIcon('x').setTooltip(t('common.close'))
    closeBtn.extraSettingsEl.addClass('pm-te-header-btn')
    closeBtn.onClick(() => {
      this.cancelled = true
      this.host.close()
    })
    this.host.onHeader?.(start, header.createDiv('pm-te-header-end'))

    const body = contentEl.createDiv('pm-te-body')

    const titleWrap = body.createDiv('pm-te-title-wrap')
    const titleInput = titleWrap.createEl('textarea', { cls: 'pm-te-title' })
    this.titleInput = titleInput
    titleInput.rows = 1
    titleInput.value = this.task.title
    titleInput.placeholder = t('taskEditor.titlePlaceholder')
    titleInput.spellcheck = false
    const autosizeTitle = () => {
      titleInput.setCssProps({ '--te-title-height': 'auto' })
      titleInput.setCssProps({ '--te-title-height': titleInput.scrollHeight + 'px' })
    }
    const titleError = titleWrap.createDiv({ cls: 'pm-modal-title-error', attr: { hidden: '' } })
    const clearTitleError = () => {
      if (titleError.hasAttribute('hidden')) return
      titleError.setAttribute('hidden', '')
      titleError.setText('')
      titleInput.classList.remove('pm-input-error')
    }
    const showTitleError = (message: string) => {
      titleError.setText(message)
      titleError.removeAttribute('hidden')
      titleInput.classList.add('pm-input-error')
      titleInput.focus()
      titleInput.select()
    }
    titleInput.addEventListener('input', () => {
      this.task.title = titleInput.value
      clearTitleError()
      autosizeTitle()
    })
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !Keymap.isModifier(e, this.plugin.settings.editorSaveModifier)) e.preventDefault()
    })
    window.setTimeout(autosizeTitle, 0)

    const config = this.plugin.store.configFor(this.project)
    const holds: Record<TaskModule, boolean> = {
      description: !!this.task.description.trim(),
      subtasks: this.task.subtasks.length > 0,
      repeat: !!this.task.recurrence,
      time: !!this.task.timeEstimate || !!this.task.timeLogs?.length
    }
    const listed = (config.taskLayout ?? DEFAULT_TASK_LAYOUT).modules
    const left = TASK_MODULES.filter((id) => !listed.includes(id))
    const isWanted = (id: TaskModule): boolean => holds[id] || this.shownExtras.has(id)
    const shownModules = [...listed, ...left.filter(isWanted)]

    const props = body.createDiv('pm-te-props')
    renderTaskFormFields(props, {
      task: this.task,
      project: this.project,
      plugin: this.plugin,
      parentId: this.parentId,
      setProject: this.choosesProject ? safeAsync((path: string) => this.setProject(path)) : undefined,
      setParentId: (id) => {
        // The day a new task starts out with would stand in the way of its parent's.
        if (this.isNew && id && !this.parentId && this.task.due === today().toString()) this.task.due = ''
        this.parentId = id
      },
      rerender: () => this.render(),
      shownExtras: this.shownExtras,
      blocks: this.blocks,
      targets: this.targets,
      syncCopies: safeAsync(() => this.syncCopies()),
      openTask: (path) => this.openLinkedTask(path),
      hiddenModules: left.filter((id) => !isWanted(id) && !(id === 'time' && this.task.type === 'milestone'))
    })

    const modules: Record<TaskModule, () => void> = {
      description: () => this.renderDescription(body),
      subtasks: () => {
        this.addTypedSubtask = renderSubtasksPanel(body, {
          task: this.task,
          config,
          openSubtask: (path) => this.openLinkedTask(path),
          shown: this.shownExtras,
          pending: () => this.pendingRemovals(),
          removeWritten: (sub, anchor, redraw) => this.removeSubtask(sub, anchor, redraw),
          inheritedDue: this.task.due
            ? t('taskForm.inheritedDue', { date: formatDateShort(this.task.due) })
            : inheritedDue(this.project, this.parentId),
          renderPeople: (container, people) =>
            renderPersonPicker({
              ...people,
              container,
              plugin: this.plugin,
              sourcePath: this.project.filePath,
              extra: () => [...this.project.teamMembers, ...collectAllAssignees(this.project.tasks)],
              addLabel: t('taskForm.assign')
            })
        })
      },
      repeat: () => renderRepeatPanel(body, this.task),
      time: () => renderTimeTrackingPanel(body, this.task)
    }
    for (const id of shownModules) modules[id]()

    const footer = contentEl.createDiv('pm-te-footer')

    if (!this.isNew && this.task.filePath) {
      const filePath = this.task.filePath
      const pathHint = footer.createSpan({ cls: 'pm-te-footer-path pm-te-copyable' })
      const fileIcon = pathHint.createSpan({ cls: 'pm-te-footer-icon' })
      setIcon(fileIcon, 'file-text')
      pathHint.createSpan({ text: filePath })
      setTooltip(pathHint, t('taskEditor.copyPath'))
      pathHint.addEventListener(
        'click',
        safeAsync(async () => {
          await navigator.clipboard.writeText(filePath)
          new Notice(t('taskEditor.copiedPath'))
        })
      )
    }

    footer.createDiv('pm-footer-spacer')

    new ButtonComponent(footer).setButtonText(t('common.cancel')).onClick(() => {
      this.cancelled = true
      this.host.close()
    })

    const modifier = this.plugin.settings.editorSaveModifier
    const saveBtn = new ButtonComponent(footer)
      .setButtonText(t(this.isNew ? 'taskEditor.create' : 'taskEditor.save', { shortcut: saveShortcutLabel(modifier) }))
      .setCta()
    let saving = false
    const doSave = async () => {
      if (saving) return
      saving = true
      try {
        if (!this.task.title.trim()) {
          titleInput.focus()
          titleInput.classList.add('pm-input-error')
          return
        }
        clearTitleError()
        await this.persistTask()
        this.saved = true
        this.host.close()
      } catch (err) {
        if (err instanceof TaskFileNameConflictError) {
          showTitleError(t('taskEditor.titleConflict', { name: err.fileName }))
          return
        }
        if (err instanceof SaveStoppedError) return
        if (err instanceof TaskGoneError) {
          new Notice(t('taskEditor.gone'), 10_000)
          return
        }
        console.error('[PM]', err)
        new Notice(err instanceof ReadableError ? err.message : t('common.somethingWentWrong'))
      } finally {
        saving = false
      }
    }

    saveBtn.onClick(() => {
      void doSave()
    })

    if (this.saveKeyHandler) this.host.scope.unregister(this.saveKeyHandler)
    this.saveKeyHandler = this.host.scope.register([modifier], 'Enter', () => {
      void doSave()
      return false
    })
  }
}
