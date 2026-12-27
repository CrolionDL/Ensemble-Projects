import {
  type MessageKey,
  type PMSettings,
  type TaskField,
  type TaskLayout,
  type TaskModule,
  DEFAULT_TASK_LAYOUT,
  TASK_FIELDS,
  formatDateShort,
  getDefaultPriorityId,
  getDefaultStatusId,
  getPriorityConfig,
  getStatusConfig,
  layoutParts,
  t,
  today
} from '@dotpm/core'
import { ChipButton, IconButton, renderGlyph } from '@dotpm/ui'

type Part = TaskField | TaskModule

const PARTS: Record<Part, { label: MessageKey; icon: string }> = {
  type: { label: 'taskForm.type', icon: 'shapes' },
  status: { label: 'taskForm.status', icon: 'circle-dot' },
  start: { label: 'taskForm.start', icon: 'play' },
  priority: { label: 'taskForm.priority', icon: 'flag' },
  due: { label: 'taskForm.due', icon: 'calendar-clock' },
  assignees: { label: 'taskForm.assignees', icon: 'users' },
  progress: { label: 'taskForm.progress', icon: 'percent' },
  mode: { label: 'progress.mode', icon: 'calendar-clock' },
  links: { label: 'taskLayout.links', icon: 'link-2' },
  tags: { label: 'taskForm.tags', icon: 'tag' },
  external: { label: 'task.external', icon: 'share-2' },
  distribution: { label: 'distribution.to', icon: 'split' },
  weight: { label: 'progress.weight', icon: 'scale' },
  scale: { label: 'progress.scale', icon: 'ruler' },
  ceiling: { label: 'progress.ceiling', icon: 'shield-check' },
  check: { label: 'progress.check', icon: 'bell' },
  thresholds: { label: 'plan.thresholds', icon: 'gauge' },
  repeat: { label: 'taskForm.repeat', icon: 'repeat' },
  customFields: { label: 'settings.customFields.name', icon: 'list-plus' },
  description: { label: 'common.description', icon: 'text' },
  subtasks: { label: 'subtasks.heading', icon: 'git-branch' },
  time: { label: 'taskLayout.time', icon: 'timer' }
}

/** What a part of a task's page is called, for lists that offer it. */
export function taskPart(id: Part): { id: string; label: string; icon: string } {
  const { label, icon } = PARTS[id]
  return { id, label: t(label), icon }
}

const isField = (id: Part): id is TaskField => (TASK_FIELDS as readonly string[]).includes(id)

/** Fields that take a whole row of the page, as TaskFormFields draws them. */
const WHOLE_ROW: readonly Part[] = ['links', 'customFields']

/** `list` with `id` in front of `before`, or at its end. Puts in an entry that isn't there yet. */
export function placed<T>(list: readonly T[], id: T, before: T | null): T[] {
  if (id === before) return [...list]
  const rest = list.filter((entry) => entry !== id)
  const at = before === null ? -1 : rest.indexOf(before)
  return at < 0 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)]
}

/**
 * A task's page in miniature, every part where the page will have it: fields two to a row,
 * the sections below. Hidden parts keep their place, faded. Every change hands over a new template.
 */
export function renderTaskLayoutEditor(
  parent: HTMLElement,
  initial: TaskLayout,
  settings: Pick<PMSettings, 'statuses' | 'priorities' | 'customFields'>,
  onChange: (layout: TaskLayout) => void
): void {
  const root = parent.createDiv('pm-task-layout')
  let layout = initial
  let dragged: Part | null = null

  const samples: Partial<Record<TaskField, string>> = {
    type: t('taskForm.typeTask'),
    status: getStatusConfig(settings.statuses, getDefaultStatusId(settings.statuses))?.label,
    start: formatDateShort(today().toString()),
    due: formatDateShort(today().add({ days: 5 }).toString()),
    priority: getPriorityConfig(settings.priorities, getDefaultPriorityId(settings.priorities))?.label,
    assignees: t('taskForm.assign'),
    progress: '30%',
    mode: t('progress.modeManual'),
    tags: t('taskForm.addTags'),
    external: t('common.no'),
    distribution: t('distribution.add')
  }

  const change = (next: TaskLayout, focus?: Part): void => {
    layout = next
    draw()
    onChange(layout)
    if (focus) root.querySelector<HTMLElement>(`[data-part="${focus}"]`)?.focus()
  }
  /** Keeps the order of the hidden parts only where it isn't what it would be anyway. */
  const arrange = (all: TaskLayout, isShown: (id: Part) => boolean): TaskLayout => {
    const next = { fields: all.fields.filter(isShown), modules: all.modules.filter(isShown) }
    if (JSON.stringify(layoutParts(next)) === JSON.stringify(all)) return next
    return { ...next, order: [...all.fields, ...all.modules] }
  }
  const isShown = (id: Part): boolean => (isField(id) ? layout.fields.includes(id) : layout.modules.includes(id))
  const place = (id: Part, before: Part | null, focus = false): void => {
    const all = layoutParts(layout)
    const next = isField(id)
      ? { ...all, fields: placed(all.fields, id, before as TaskField | null) }
      : { ...all, modules: placed(all.modules, id, before as TaskModule | null) }
    change(arrange(next, isShown), focus ? id : undefined)
  }
  const toggle = (id: Part): void => {
    const shown = isShown(id)
    change(arrange(layoutParts(layout), (entry) => (entry === id ? !shown : isShown(entry))))
    root.querySelector<HTMLElement>(`[data-part="${id}"] .pm-sheet-hide`)?.focus()
  }

  const clearMarks = (): void => {
    for (const el of root.querySelectorAll('.is-before, .is-after, .is-target')) {
      el.removeClass('is-before', 'is-after', 'is-target')
    }
  }
  const makeDraggable = (el: HTMLElement, id: Part): void => {
    el.dataset.part = id
    el.draggable = true
    el.addEventListener('dragstart', (e) => {
      dragged = id
      e.dataTransfer?.setData('text/plain', id)
      el.addClass('is-dragging')
      root.addClass(isField(id) ? 'is-moving-field' : 'is-moving-module')
    })
    el.addEventListener('dragend', () => {
      dragged = null
      el.removeClass('is-dragging')
      root.removeClass('is-moving-field', 'is-moving-module')
      clearMarks()
    })
  }

  /** Takes parts of its own kind, and drops them where the mark shows. */
  const acceptParts = (area: HTMLElement, list: Part[], ofKind: (id: Part) => boolean): void => {
    let before: Part | null = null
    area.addEventListener('dragover', (e) => {
      if (!dragged || !ofKind(dragged)) return
      e.preventDefault()
      clearMarks()
      const over = (e.target as HTMLElement).closest<HTMLElement>('[data-part]')
      const at = over ? list.indexOf(over.dataset.part as Part) : -1
      if (!over || at < 0) {
        before = null
        area.addClass('is-target')
        return
      }
      const box = over.getBoundingClientRect()
      const across = isField(list[at]) && !WHOLE_ROW.includes(list[at])
      const after = across ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
      before = after ? (list[at + 1] ?? null) : list[at]
      over.addClass(after ? 'is-after' : 'is-before')
      over.toggleClass('is-across', across)
    })
    area.addEventListener('drop', (e) => {
      if (!dragged || !ofKind(dragged)) return
      e.preventDefault()
      place(dragged, before)
    })
  }

  const drawPart = (area: HTMLElement, id: Part, cls: string): HTMLElement => {
    const el = area.createDiv({ cls, attr: { tabindex: '0', role: 'listitem', 'aria-label': taskPart(id).label } })
    makeDraggable(el, id)
    el.toggleClass('is-hidden', !isShown(id))
    const { fields, modules } = layoutParts(layout)
    const list: Part[] = isField(id) ? fields : modules
    el.addEventListener('keydown', (e) => {
      const at = list.indexOf(id)
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        if (at > 0) place(id, list[at - 1], true)
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        if (at < list.length - 1) place(id, list[at + 2] ?? null, true)
      } else return
      e.preventDefault()
    })
    return el
  }
  const addHide = (el: HTMLElement, id: Part): void => {
    const shown = isShown(id)
    const button = new IconButton(el)
      .setIcon(shown ? 'eye' : 'eye-off')
      .setTooltip(t(shown ? 'taskLayout.hide' : 'taskLayout.show'))
      .onClick(() => toggle(id))
    button.el.addClass('pm-sheet-hide')
    button.el.setAttribute('aria-pressed', String(!shown))
  }
  const heading = (el: HTMLElement, id: Part): HTMLElement => {
    const head = el.createDiv('pm-sheet-heading')
    head.createSpan({ text: taskPart(id).label })
    addHide(head, id)
    return head
  }
  const line = (el: HTMLElement, width: string): void => {
    el.createDiv('pm-sheet-line').style.width = width
  }
  const labelled = (el: HTMLElement, label: string, icon: string, value: string, id?: Part): void => {
    const cell = el.createDiv('pm-sheet-name')
    const name = cell.createSpan('pm-sheet-label')
    renderGlyph(name, { icon })
    name.createSpan({ text: label })
    if (id) addHide(cell, id)
    el.createSpan({ cls: 'pm-sheet-value', text: value })
  }

  const drawField = (grid: HTMLElement, id: TaskField): void => {
    if (id === 'customFields') {
      const el = drawPart(grid, id, 'pm-sheet-part pm-sheet-part--wide pm-sheet-section')
      heading(el, id)
      const names = settings.customFields.slice(0, 4).map((field) => field.name)
      const row = el.createDiv('pm-sheet-fields')
      for (const name of names) row.createSpan({ cls: 'pm-sheet-label', text: name })
      if (!names.length) row.createSpan({ cls: 'pm-sheet-value', text: t('settings.customFields.empty') })
      return
    }
    if (id === 'links') {
      const el = drawPart(grid, id, 'pm-sheet-part pm-sheet-part--wide pm-sheet-pair')
      labelled(el.createDiv('pm-sheet-half'), t('taskForm.dependsOn'), 'link-2', t('taskForm.addDependency'), id)
      labelled(el.createDiv('pm-sheet-half'), t('taskForm.blocks'), 'link-2', t('taskForm.addBlocked'))
      return
    }
    const el = drawPart(grid, id, 'pm-sheet-part')
    const { label, icon } = taskPart(id)
    labelled(el, label, icon, samples[id] ?? '—', id)
  }

  const drawModule = (area: HTMLElement, id: TaskModule): void => {
    const el = drawPart(area, id, 'pm-sheet-part pm-sheet-section')
    heading(el, id)
    if (id === 'description') {
      line(el, '85%')
      line(el, '60%')
    } else if (id === 'subtasks') {
      for (const width of ['45%', '35%']) {
        const row = el.createDiv('pm-sheet-subtask')
        row.createSpan('pm-sheet-box')
        line(row, width)
      }
    } else if (id === 'repeat') {
      el.createDiv('pm-sheet-fields').createSpan({ cls: 'pm-sheet-value', text: t('taskForm.repeatNone') })
    } else line(el, '30%')
  }

  const draw = (): void => {
    root.empty()
    const { fields, modules: sections } = layoutParts(layout)
    const sheet = root.createDiv('pm-sheet')
    sheet.createDiv({ cls: 'pm-sheet-title', text: t('taskLayout.sampleTitle') })
    const grid = sheet.createDiv({ cls: 'pm-sheet-grid', attr: { role: 'list' } })
    for (const id of fields) drawField(grid, id)
    acceptParts(grid, fields, isField)
    const modules = sheet.createDiv({ cls: 'pm-sheet-modules', attr: { role: 'list' } })
    for (const id of sections) drawModule(modules, id)
    acceptParts(modules, sections, (id) => !isField(id))

    new ChipButton(root)
      .setVariant('flat')
      .setLabel(t('taskLayout.reset'))
      .setDisabled(JSON.stringify(layout) === JSON.stringify(DEFAULT_TASK_LAYOUT))
      .onClick(() => change(structuredClone(DEFAULT_TASK_LAYOUT)))
      .el.addClass('pm-task-layout-reset')
  }
  draw()
}
