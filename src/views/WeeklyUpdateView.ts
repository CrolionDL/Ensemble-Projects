import { ItemView, type Menu, Notice, Scope, type ViewStateResult, type WorkspaceLeaf } from 'obsidian'
import { KEY_MILESTONE_ICON, MILESTONE_ICON } from '#ui/icons'
import type PMPlugin from '#main'
import { renderCheckActions } from './checks'
import {
  isKeyMilestone,
  type FlatTask,
  type Project,
  type ResolvedProjectConfig,
  type Task,
  findTaskById,
  flattenTasks,
  isTerminalStatus,
  progressChoices,
  progressSource,
  shownProgress,
  t,
  tasksProgress,
  tn,
  today,
  progressFixedReason
} from '@dotpm/core'
import {
  ChipButton,
  EmptyState,
  IconButton,
  Popover,
  SplitButton,
  ViewHeader,
  renderBreadcrumb,
  renderDateControl,
  renderGlyph,
  renderOptionRow,
  renderSelectControl,
  safeAsync,
  setTooltip
} from '@dotpm/ui'
import type { ProjectRef, VaultIndex } from '#store'
import { confirmDialog, openTaskByPath } from '#ui/ModalFactory'
import { NativeHeader, homeCrumb, renderUpButton } from '#ui/pageNav'
import { openSnapshot } from '#modals/SnapshotModal'
import { UpdateResultModal, reviewUpdate } from '#modals/UpdateReviewModal'
import type { DraftEntry, UpdateField } from '../update/UpdateDraft'
import {
  type DraftChange,
  type Evaluation,
  dropSatisfied,
  evaluateDraft,
  fieldLabel,
  missingChanges,
  valueText
} from '../update/evaluate'
import { planUpdate, saveUpdate } from '../update/save'
import { clickTarget } from './PMViewRouter'
import { dressMenu } from '#ui/PluginMenu'

export const PM_UPDATE_VIEW_TYPE = 'ensemble-weekly-update'

export interface WeeklyUpdateState {
  /** A project to narrow the page to, with everything under it. */
  root?: string
  showFinished?: boolean
  /** Narrows the page to what still needs a look. */
  only?: Only
  [key: string]: unknown
}

const ONLY = ['check', 'changed', 'conflict'] as const
type Only = (typeof ONLY)[number]
const ONLY_LABEL = {
  check: 'update.onlyCheck',
  changed: 'update.onlyChanged',
  conflict: 'update.onlyConflict'
} as const

interface Group {
  ref: ProjectRef
  project: Project
  config: ResolvedProjectConfig
  evaluation: Evaluation
  rows: FlatTask[]
}

const RELOAD_MS = 150

const FIXED_LABEL = {
  done: 'update.byStatus',
  copies: 'update.byCopies',
  subtasks: 'update.bySubtasks',
  'by-date': 'update.byDate'
} as const

/** Every sub-project's tasks on one page, for entering a week's progress in one go. */
export class WeeklyUpdateView extends ItemView {
  private state: WeeklyUpdateState = {}
  private headerEl!: HTMLElement
  private native!: NativeHeader
  private bodyEl!: HTMLElement
  private header: ViewHeader | null = null
  private countEl!: HTMLElement
  private discardButton: ChipButton | null = null
  private onlyButtons = new Map<Only, ChipButton>()
  private onlyCounts: Record<Only, number> = { check: 0, changed: 0, conflict: 0 }
  private projects = new Map<string, Project>()
  private timer: number | null = null
  private saving = false
  private loads = 0

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: PMPlugin
  ) {
    super(leaf)
    this.navigation = true
    this.scope = new Scope(this.app.scope)
    this.scope.register(['Mod'], 's', () => {
      this.save()
      return false
    })
  }

  getViewType(): string {
    return PM_UPDATE_VIEW_TYPE
  }
  getDisplayText(): string {
    return t('update.title')
  }
  getIcon(): string {
    return 'clipboard-pen'
  }

  private get draft() {
    return this.plugin.updateDraft
  }

  getState(): WeeklyUpdateState {
    return this.state
  }

  async setState(state: WeeklyUpdateState, result: ViewStateResult): Promise<void> {
    this.state = { root: state.root, showFinished: state.showFinished, only: ONLY.find((only) => only === state.only) }
    await super.setState(state, result)
    this.renderHeader()
    await this.reload()
  }

  getEphemeralState(): Record<string, unknown> {
    return { ...super.getEphemeralState(), scroll: this.bodyEl.scrollTop }
  }

  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state)
    const scroll = (state as { scroll?: unknown } | null)?.scroll
    if (typeof scroll === 'number') this.bodyEl.scrollTop = scroll
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (source === 'more-options') dressMenu(menu)
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    const root = this.contentEl
    root.empty()
    root.addClasses(['pm-root', 'pm-update-page'])
    this.headerEl = root.createDiv('pm-vh-mount')
    this.native = new NativeHeader(this, this.plugin)
    this.bodyEl = root.createDiv('pm-update')
    this.renderHeader()
    this.register(this.plugin.index.onChange(() => this.scheduleReload()))
    this.register(this.plugin.store.onProjectChanged(() => this.scheduleReload()))
    return Promise.resolve()
  }

  /** Obsidian closes a page without asking, so what isn't saved stays in the draft, and says so. */
  onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.header?.destroy()
    this.header = null
    const { count } = this.draft
    if (count && !this.saving) new Notice(tn('update.kept', count), 6000)
    return Promise.resolve()
  }

  private scheduleReload(): void {
    if (this.saving) return
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.timer = null
      void this.reload()
    }, RELOAD_MS)
  }

  /** The projects in the order of their tree, parents first. */
  private refs(): ProjectRef[] {
    const { index } = this.plugin
    const root = this.state.root ? index.projectRef(this.state.root) : null
    const roots = root ? [root] : index.rootRefs()
    return roots.flatMap((ref) => [ref, ...index.descendantRefs(ref.path)])
  }

  async reload(): Promise<void> {
    const load = ++this.loads
    const refs = this.refs()
    // Projects with changes waiting are read whatever the page is narrowed to.
    const waiting = new Set(this.draft.entries().map((entry) => entry.projectId))
    const extra = this.plugin.index.projectRefs().filter((ref) => waiting.has(ref.id))
    const paths = [...new Set([...refs, ...extra].map((ref) => ref.path))]
    const loaded = await this.plugin.store.loadProjects(paths)
    if (load !== this.loads || !this.header) return
    this.projects = new Map(loaded.map((project) => [project.filePath, project]))
    this.renderBody()
  }

  private renderHeader(): void {
    this.header?.destroy()
    const { index } = this.plugin
    const header = new ViewHeader(this.headerEl)
    this.header = header
    this.native.mount(header.start, header.end)
    const above = [homeCrumb(this.plugin, this.leaf)]
    renderUpButton(header.start, above)
    renderBreadcrumb(header.context, {
      icon: 'clipboard-pen',
      ancestors: above,
      title: t('update.title'),
      foldLabel: t('header.parentProjects')
    })
    this.countEl = header.view.createSpan('pm-update-count')

    const root = this.state.root ? index.projectRef(this.state.root) : null
    const scope = new ChipButton(header.query)
      .setIcon('folder-kanban')
      .setLabel(root?.title ?? t('header.allProjects'))
      .setAriaLabel(t('update.scope'))
      .setChevron(true)
      .setActive(!!root)
    scope.onClick(() => this.pickScope(scope.el))
    new ChipButton(header.query)
      .setIcon('circle-check')
      .setLabel(t('update.showFinished'))
      .setAriaLabel(t('update.showFinished'))
      .setActive(!!this.state.showFinished)
      .onClick(() => this.narrow({ showFinished: !this.state.showFinished }))

    this.onlyButtons = new Map(
      ONLY.map((only) => {
        const label = t(ONLY_LABEL[only])
        const button = new ChipButton(header.query)
          .setLabel(label)
          .setAriaLabel(`${t('update.only')}: ${label}`)
          .onClick(() => this.narrow({ only: this.state.only === only ? undefined : only }))
        return [only, button]
      })
    )

    // Beside the save button, but folding into Tune with the rest when the row is short.
    this.discardButton = new ChipButton(header.options)
      .setIcon('undo-2')
      .setLabel('')
      .setAriaLabel(t('update.discardAll'))
      .setTooltip(t('update.discardAll'))
      .onClick(() => this.discard())
    new ChipButton(header.options)
      .setIcon('camera')
      .setLabel(t('snapshot.save'))
      .setAriaLabel(t('snapshot.save'))
      .setTooltip(t('snapshot.hint'))
      .onClick(() => openSnapshot(this.plugin, this.state.root))
    new SplitButton(header.actions)
      .setIcon('save')
      .setLabel(t('update.save'))
      .onClick(() => this.save())
    header.setTuneItems(() => {
      const { count } = this.draft
      return [
        [
          {
            icon: 'folder-kanban',
            label: t('update.scope'),
            state: root?.title ?? t('header.allProjects'),
            onOpen: (anchor) => this.pickScope(anchor)
          },
          {
            icon: this.state.showFinished ? 'check' : 'circle-check',
            label: t('update.showFinished'),
            state: t(this.state.showFinished ? 'common.on' : 'common.off'),
            onOpen: () => this.narrow({ showFinished: !this.state.showFinished })
          }
        ],
        ONLY.map((only) => ({
          icon: this.state.only === only ? 'check' : 'list-filter',
          label: t(ONLY_LABEL[only]),
          state: String(this.onlyCounts[only]),
          onOpen: () => this.narrow({ only: this.state.only === only ? undefined : only })
        })),
        [
          { icon: 'camera', label: t('snapshot.save'), onOpen: () => openSnapshot(this.plugin, this.state.root) },
          ...(count
            ? [{ icon: 'undo-2', label: t('update.discardAll'), state: String(count), onOpen: () => this.discard() }]
            : [])
        ]
      ]
    })
    this.syncHeader()
  }

  private pickScope(anchor: HTMLElement): void {
    const { index } = this.plugin
    const refs = index.rootRefs().flatMap((ref) => [ref, ...index.descendantRefs(ref.path)])
    Popover.show({ anchor, width: 260 }, (content, close) => {
      const search = content.createEl('input', { cls: 'pm-pop-field', attr: { placeholder: t('header.search') } })
      const list = content.createDiv('pm-pop-list')
      const option = (label: string, root?: ProjectRef): void => {
        renderOptionRow(list, {
          label,
          icon: root ? undefined : 'library',
          color: root?.color,
          selected: (this.state.root ?? '') === (root?.path ?? ''),
          onPick: () => {
            close()
            this.narrow({ root: root?.path })
          }
        })
      }
      const draw = (): void => {
        list.empty()
        const query = search.value.trim().toLowerCase()
        if (!query) option(t('header.allProjects'))
        for (const ref of refs) if (ref.title.toLowerCase().includes(query)) option(ref.title, ref)
      }
      search.addEventListener('input', draw)
      draw()
    })
  }

  private syncHeader(): void {
    const { count } = this.draft
    const text = count ? tn('update.unsaved', count) : t('update.noChanges')
    this.countEl.empty()
    this.countEl.createSpan({ cls: 'pm-update-count-text', text })
    this.countEl.createSpan({ cls: 'pm-update-count-short', text: String(count), attr: { 'aria-label': text } })
    this.countEl.toggleClass('pm-update-count--some', count > 0)
    this.discardButton?.setDisabled(count === 0)
    for (const [only, button] of this.onlyButtons) {
      button.setBadge(this.onlyCounts[only]).setActive(this.state.only === only)
    }
    this.header?.tune.setBadge(this.state.only ? 1 : 0).setActive(!!this.state.only)
    this.header?.fit()
  }

  private narrow(change: Partial<WeeklyUpdateState>): void {
    this.state = { ...this.state, ...change }
    this.app.workspace.requestSaveLayout()
    this.renderHeader()
    this.bodyEl.scrollTop = 0
    void this.reload()
  }

  private readonly discard = safeAsync(async () => {
    const { count } = this.draft
    if (!count || !(await confirmDialog(this.app, tn('update.discardConfirm', count), t('update.discard')))) return
    this.draft.clear()
    this.renderBody()
  })

  private readonly save = safeAsync(async () => {
    if (this.saving) return
    if (!this.draft.count) {
      new Notice(t('update.noChanges'))
      return
    }
    this.saving = true
    try {
      let changedSince = false
      // Shown again whenever the notes moved on while the list was open: only a list as confirmed is written.
      for (;;) {
        const plan = await planUpdate(this.plugin, this.draft)
        if (!plan.changes.length && !plan.blocked.length) {
          new Notice(t('update.alreadySaved'))
          return
        }
        if (!(await reviewUpdate(this.app, plan, changedSince))) return
        const result = await saveUpdate(this.plugin, this.draft, plan)
        if (result) {
          if (result.failed.length || result.sideDiffers) new UpdateResultModal(this.app, result).open()
          else new Notice(this.savedText(result.saved.length, result.side.length))
          return
        }
        changedSince = true
      }
    } finally {
      this.saving = false
      await this.reload()
    }
  })

  private savedText(saved: number, moved: number): string {
    const text = tn('update.savedNotice', saved)
    return moved ? `${text} ${tn('update.movedNotice', moved)}` : text
  }

  redraw(): void {
    this.renderHeader()
    this.scheduleReload()
  }

  private group(ref: ProjectRef): Group | null {
    const project = this.projects.get(ref.path)
    if (!project) return null
    const config = this.plugin.store.configFor(project)
    dropSatisfied(this.draft, project)
    const entries = this.draft.entries().filter((entry) => entry.projectId === project.id)
    const evaluation = evaluateDraft(project, config, entries)
    // An unfinished or changed task brings the ones above it along, so its place stays clear.
    const keep = new Set<string>()
    const { only } = this.state
    const wanted = new Set(
      evaluation.changes.filter(({ issue }) => only !== 'conflict' || issue).map(({ entry }) => entry.taskId)
    )
    const flat = flattenTasks(project.tasks).filter(({ task }) => !task.archived)
    for (const row of flat) {
      if (only && !wanted.has(row.task.id)) continue
      const open = !isTerminalStatus(row.task.status, config.statuses)
      if (!this.state.showFinished && !open && !entries.some((entry) => entry.taskId === row.task.id)) continue
      for (let id: string | null = row.task.id; id && !keep.has(id); id = project.taskIndex.get(id)?.parentId ?? null) {
        keep.add(id)
      }
    }
    return { ref, project, config, evaluation, rows: flat.filter(({ task }) => keep.has(task.id)) }
  }

  private renderBody(): void {
    const { bodyEl } = this
    const { scrollTop } = bodyEl
    const focused = bodyEl.contains(activeDocument.activeElement)
      ? activeDocument.activeElement?.closest<HTMLElement>('[data-update-cell]')?.dataset.updateCell
      : undefined
    bodyEl.empty()

    const refs = this.refs()
    const groups = refs.map((ref) => this.group(ref)).filter((group) => group !== null)
    const { only } = this.state
    const shown = only === 'check' ? [] : groups.filter((group) => group.rows.length)
    const changes = groups.flatMap((group) => group.evaluation.changes)
    const tasksOf = (list: DraftChange[]): number => new Set(list.map(({ entry }) => entry)).size
    const checks = this.checks(refs)
    this.onlyCounts = {
      check: checks.length,
      changed: tasksOf(changes),
      conflict: tasksOf(changes.filter(({ issue }) => issue))
    }
    this.renderElsewhere(groups)
    if (!only || only === 'check') this.renderChecks(checks)
    this.syncHeader()
    if (!shown.length) {
      if (only !== 'check' || !checks.length) this.renderNothing(refs.length > 0)
      return
    }
    // Two columns split where the rows balance, in order, so wrapping to one keeps the order.
    const grid = bodyEl.createDiv('pm-update-grid')
    const total = shown.reduce((sum, group) => sum + group.rows.length + 2, 0)
    let column = grid.createDiv('pm-update-column')
    let filled = 0
    shown.forEach((group, i) => {
      const size = group.rows.length + 2
      if (i > 0 && grid.childElementCount === 1 && filled + size / 2 > total / 2) {
        column = grid.createDiv('pm-update-column')
      }
      filled += size
      this.renderGroup(column, group)
    })
    bodyEl.scrollTop = scrollTop
    if (focused) {
      bodyEl.querySelector<HTMLElement>(`[data-update-cell="${CSS.escape(focused)}"] button`)?.focus({
        preventScroll: true
      })
    }
  }

  private renderNothing(anyProject: boolean): void {
    const state = new EmptyState(this.bodyEl).setIcon('clipboard-check')
    if (!this.plugin.index.ready) state.setTitle(t('list.looking'))
    else if (!anyProject) state.setTitle(t('list.empty'))
    else if (this.state.only) {
      state.setTitle(t('update.noneMatch')).setAction(t('plan.showAllProjects'), () => this.narrow({ only: undefined }))
    } else state.setTitle(t('update.nothingOpen')).setBody(t('update.nothingOpenBody'))
  }

  /** Changes with no row to sit in: their task is gone, or its project is outside the page as narrowed. */
  private renderElsewhere(groups: Group[]): void {
    const listed = new Set(
      groups.flatMap((group) => group.evaluation.changes.filter((c) => c.issue?.kind !== 'missing'))
    )
    const onPage = new Set([...listed].map((change) => change.entry))
    const live = new Set(this.plugin.index.projectRefs().map((ref) => ref.id))
    const byId = new Map([...this.projects.values()].map((project) => [project.id, project]))
    const rest = this.draft.entries().filter((entry) => !onPage.has(entry))
    if (!rest.length) return
    const changes = rest.flatMap((entry): DraftChange[] => {
      const project = live.has(entry.projectId) ? byId.get(entry.projectId) : undefined
      return project
        ? evaluateDraft(project, this.plugin.store.configFor(project), [entry]).changes
        : missingChanges([entry])
    })
    if (!changes.length) return
    const card = this.bodyEl.createDiv('pm-card pm-card--flush pm-update-elsewhere')
    const head = card.createDiv('pm-card-head')
    head.createSpan({ cls: 'pm-card-title', text: t('update.elsewhere') })
    head.createSpan({ cls: 'pm-card-note', text: String(changes.length) })
    for (const change of changes) {
      const row = card.createDiv('pm-update-row')
      const name = row.createDiv('pm-update-name')
      name.createSpan({ cls: 'pm-update-title', text: change.taskTitle })
      name.createSpan({ cls: 'pm-update-reason', text: change.projectTitle })
      row.createSpan({ text: `${fieldLabel(change.field)}: ${change.fromText} → ${change.toText}` })
      this.renderUndo(row, change.entry)
      if (change.issue) this.renderIssue(row, change)
    }
  }

  /** Work kept by hand that has gone long enough without a change to ask about. */
  private checks(refs: ProjectRef[]): ReturnType<VaultIndex['checksDue']> {
    // A change waiting to be saved answers the question.
    return this.plugin.index.checksDue(refs).filter(({ task, project }) => {
      const next = this.draft.get(project.id, task.id)?.next
      return next?.progress === undefined && next?.status === undefined
    })
  }

  private renderChecks(due: ReturnType<VaultIndex['checksDue']>): void {
    if (!due.length) return
    const card = this.bodyEl.createDiv('pm-card pm-card--flush pm-update-elsewhere')
    const head = card.createDiv('pm-card-head pm-update-head')
    head.createSpan({ cls: 'pm-card-title', text: t('check.title') })
    head.createSpan({ cls: 'pm-card-note pm-update-note', text: t('check.updateHint') })
    for (const { task, project, days, progress } of due) {
      const row = card.createDiv('pm-update-row')
      const name = row.createDiv('pm-update-name')
      const title = name.createEl('button', { cls: 'pm-update-link pm-update-title', text: task.title })
      title.addEventListener(
        'click',
        safeAsync(() => openTaskByPath(this.plugin, task.path))
      )
      name.createSpan({ cls: 'pm-update-reason', text: project.title })
      row.createSpan({ cls: 'pm-update-total', text: `${progress}%` })
      renderCheckActions(row, this.plugin, project, task, days)
    }
  }

  private renderGroup(parent: HTMLElement, group: Group): void {
    const { ref, project, config, evaluation, rows } = group
    const card = parent.createDiv('pm-card pm-card--flush')
    const head = card.createDiv('pm-card-head pm-update-head')
    renderGlyph(head, { icon: ref.icon, color: ref.color })
    const title = head.createEl('button', { cls: 'pm-update-link pm-card-title', text: ref.title })
    title.addEventListener(
      'click',
      safeAsync((event: MouseEvent) => this.plugin.router.openProjectLink(ref.path, clickTarget(event, this.leaf)))
    )
    const parentRef = this.plugin.index.parentOf(ref.path)
    head.createSpan({
      cls: 'pm-card-note pm-update-note',
      text: [parentRef?.title, tn('count.tasks', rows.length)].filter(Boolean).join(' · ')
    })
    const now = tasksProgress(project.tasks, config)
    const then = tasksProgress(evaluation.tasks, config)
    if (now !== null && then !== null) {
      const [from, to] = [Math.round(now), Math.round(then)]
      const total = head.createSpan({
        cls: 'pm-update-total',
        text: from === to ? `${to}%` : `${from}% → ${to}%`
      })
      total.toggleClass('pm-update-total--moved', from !== to)
      setTooltip(total, t('update.projectProgress'))
    }
    const top = Math.min(...rows.map((row) => row.depth))
    for (const row of rows) this.renderTask(card, group, row.task, row.depth - top)
  }

  private renderTask(card: HTMLElement, group: Group, live: Task, depth: number): void {
    const { project, config, evaluation } = group
    const task = evaluation.applied.get(live.id) ?? live
    const entry = this.draft.get(project.id, live.id)
    const changes = evaluation.changes.filter((change) => change.entry === entry)
    const row = card.createDiv('pm-update-row')

    const name = row.createDiv('pm-update-name')
    name.style.setProperty('--pm-update-depth', String(depth))
    if (live.type === 'milestone') {
      renderGlyph(name, { icon: isKeyMilestone(live) ? KEY_MILESTONE_ICON : MILESTONE_ICON })
    }
    const title = name.createEl('button', { cls: 'pm-update-link pm-update-title', text: live.title })
    title.addEventListener(
      'click',
      safeAsync(async () => {
        if (live.filePath) await openTaskByPath(this.plugin, live.filePath)
      })
    )

    const cells = row.createDiv('pm-update-cells')
    const status = this.cell(cells, live, 'status', entry, config)
    renderSelectControl({
      container: status,
      value: entry?.next.status ?? live.status,
      placeholder: entry?.next.status,
      options: config.statuses.map(({ id, label, color, icon }) => ({ id, label, color, icon })),
      onChange: (id) => this.change(project, live, 'status', id)
    })
    this.renderProgress(this.cell(cells, live, 'progress', entry, config), group, live, task, entry)
    const due = this.cell(cells, live, 'due', entry, config)
    const dueValue = entry?.next.due ?? live.due
    due.toggleClass(
      'pm-update-cell--late',
      dueValue !== '' && dueValue < today().toString() && !isTerminalStatus(task.status, config.statuses)
    )
    renderDateControl({
      container: due,
      value: dueValue,
      emptyLabel: t('update.noDate'),
      onChange: (value) => this.change(project, live, 'due', value)
    })
    if (entry) this.renderUndo(cells, entry)
    else cells.createSpan('pm-update-undo')

    for (const change of changes) if (change.issue) this.renderIssue(row, change, live)
    if (dueValue && live.start && dueValue < live.start && entry?.next.due !== undefined) {
      const text = t('update.beforeStart', { date: valueText('start', live.start) })
      row.createDiv('pm-update-issue').createSpan({ text })
    }
  }

  private cell(
    parent: HTMLElement,
    task: Task,
    field: UpdateField,
    entry: DraftEntry | undefined,
    config: ResolvedProjectConfig
  ): HTMLElement {
    const cell = parent.createDiv(`pm-update-cell pm-update-cell--${field}`)
    cell.dataset.updateCell = `${task.id}:${field}`
    if (entry?.next[field] !== undefined) {
      cell.addClass('pm-update-cell--changed')
      setTooltip(cell, t('update.was', { value: valueText(field, entry.base[field], config) }))
    }
    return cell
  }

  private renderProgress(
    cell: HTMLElement,
    { project, config }: Group,
    live: Task,
    task: Task,
    entry: DraftEntry | undefined
  ): void {
    const source = progressSource(task, config)
    if (source !== 'own') {
      cell.createSpan({ cls: 'pm-update-fixed', text: `${shownProgress(task, config)}%` })
      cell.createSpan({
        cls: 'pm-update-reason',
        text: t(FIXED_LABEL[source])
      })
      setTooltip(cell, progressFixedReason(task, config) ?? '')
      return
    }
    const value = entry?.next.progress ?? shownProgress(task, config)
    const choices = progressChoices(task, config)
    renderSelectControl({
      container: cell,
      value: String(value),
      placeholder: `${value}%`,
      width: 120,
      options: choices.map((choice) => ({ id: String(choice), label: `${choice}%` })),
      onChange: (id) => {
        // Picking what already shows is no change, even where the note holds a number past the limit.
        const same = Number(id) === shownProgress({ ...task, progress: live.progress }, config)
        this.change(project, live, 'progress', same ? live.progress : Number(id))
      }
    })
  }

  private change<K extends UpdateField>(project: Project, task: Task, field: K, value: Task[K]): void {
    this.draft.set(project, findTaskById(project, task.id) ?? task, field, value)
    // A progress value typed before the status finished the task no longer means anything.
    if (field === 'status' && this.draft.get(project.id, task.id)?.next.progress !== undefined) {
      const config = this.plugin.store.configFor(project)
      if (progressSource({ ...task, status: String(value) }, config) !== 'own') {
        this.draft.drop(project.id, task.id, 'progress')
      }
    }
    this.renderBody()
  }

  private renderUndo(parent: HTMLElement, entry: DraftEntry): void {
    new IconButton(parent.createSpan('pm-update-undo'))
      .setIcon('undo-2')
      .setTooltip(t('update.undoRow'))
      .onClick(() => {
        this.draft.drop(entry.projectId, entry.taskId)
        this.renderBody()
      })
  }

  private renderIssue(row: HTMLElement, change: DraftChange, live?: Task): void {
    const { entry, field, issue } = change
    if (!issue) return
    const line = row.createDiv('pm-update-issue')
    line.createSpan({ text: `${fieldLabel(field)}: ${issue.text}` })
    const action = (label: string, run: () => void): void => {
      line.createEl('button', { cls: 'pm-update-link pm-update-action', text: label }).addEventListener('click', () => {
        run()
        this.renderBody()
      })
    }
    if (issue.kind === 'conflict' && live) {
      action(t('update.keepMine', { value: change.toText }), () => this.draft.rebase(entry, field, live[field]))
      action(t('update.takeTheirs'), () => this.draft.drop(entry.projectId, entry.taskId, field))
    } else action(t('update.discard'), () => this.draft.drop(entry.projectId, entry.taskId, field))
  }
}
