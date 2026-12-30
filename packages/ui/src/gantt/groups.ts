import { type Task, flattenTasks, parsePlainDate } from '@dotpm/core'
import { svgEl } from '#dom'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { type ProjectGroup, type ProjectHeading, renderHeadingName, walkGroups } from '../composites/projectHeading'
import type { GanttRow } from './bars'
import type { GanttCanvas } from './canvas'
import { HEADER_HEIGHT, ROW_HEIGHT, dateToX, scaled } from './TimelineConfig'

/** A project and the tasks of it that the view shows. */
export interface GanttGroup extends ProjectGroup {
  tasks: Task[]
}

/** The heading over a project's tasks. */
export interface GanttGroupRow extends ProjectHeading<GanttGroup> {
  row: number
  /** First and last date of the tasks shown, null while none has one. */
  span: { start: string; due: string } | null
}

export interface GanttRows {
  tasks: GanttRow[]
  groups: GanttGroupRow[]
  count: number
}

/**
 * What the timeline draws, top to bottom. Each group gets a heading, a sub-project's under its
 * parent's, and one without tasks to show gets none. Without `headed` the tasks stand alone.
 */
export function layoutRows(
  groups: GanttGroup[],
  collapsedIds: ReadonlySet<string>,
  headed = groups.length > 1,
  /** Tasks that only stand among a group's: its heading neither counts them nor spans their dates. */
  guests: ReadonlySet<string> = new Set()
): GanttRows {
  const rows: GanttRows = { tasks: [], groups: [], count: 0 }
  const addTasks = (tasks: Task[], indent: number): void => {
    for (const { task, depth, visible } of flattenTasks(tasks, collapsedIds)) {
      if (visible) rows.tasks.push({ task, depth: depth + indent, row: rows.count++ })
    }
  }
  if (!headed) {
    for (const group of groups) addTasks(group.tasks, 0)
    return rows
  }

  const tasksOf = (group: GanttGroup): Task[] => flattenTasks(group.tasks).map((flat) => flat.task)
  walkGroups(groups, collapsedIds, tasksOf, (heading, under) => {
    const tasks = under.filter((task) => !guests.has(task.id))
    const dates = tasks.flatMap((task) => [task.start, task.due]).filter((date) => parsePlainDate(date))
    dates.sort()
    const span = dates.length ? { start: dates[0], due: dates[dates.length - 1] } : null
    rows.groups.push({ ...heading, count: tasks.length, span, row: rows.count++ })
    if (!heading.collapsed) addTasks(heading.group.tasks, heading.depth + 1)
  })
  return rows
}

export interface GroupLabelActions {
  onToggle: () => unknown
  onOpen?: (event: MouseEvent) => unknown
}

/** A project's heading in the task list. Without actions it only names the project. */
export function renderGroupLabel(container: HTMLElement, row: GanttGroupRow, actions?: GroupLabelActions): HTMLElement {
  const { group, depth, collapsed } = row
  const el = container.createDiv('pm-gantt-label-row pm-gantt-group-row')
  el.setCssStyles({ height: `${ROW_HEIGHT}px`, paddingLeft: `${scaled(depth * 18 + 8)}px` })
  el.dataset.projectId = group.id
  if (actions) {
    new CollapseToggle(el, { collapsed, onToggle: () => {}, subject: group.title })
    el.addEventListener('click', () => actions.onToggle())
  } else {
    el.createSpan({ cls: 'pm-gantt-label-spacer' })
  }
  renderHeadingName(el, row, actions?.onOpen)
  el.createSpan({ text: group.progress === null ? '' : `${group.progress}%`, cls: 'pm-gantt-label-progress' })
  return el
}

/** One slim bar from the project's first date to its last, filled as far as the project is. */
export function drawGroupBar(g: SVGGElement, canvas: GanttCanvas, { group, row, span }: GanttGroupRow): void {
  const top = HEADER_HEIGHT + row * ROW_HEIGHT
  // Under the grid and the today line, which run on through it.
  canvas.svgEl.prepend(
    svgEl('rect', { x: 0, y: top, width: canvas.cfg.totalWidth, height: ROW_HEIGHT, class: 'pm-gantt-group-band' })
  )
  const start = parsePlainDate(span?.start ?? '')
  const due = parsePlainDate(span?.due ?? '')
  if (!span || !start || !due) return
  const height = scaled(8)
  const x = dateToX(canvas.cfg, start)
  const width = Math.max(dateToX(canvas.cfg, due.add({ days: 1 })) - x, height)
  const y = top + (ROW_HEIGHT - height) / 2
  const shape = { x, y, height, rx: height / 2, ry: height / 2, fill: group.color }
  const bar = svgEl('g', { class: 'pm-gantt-group-bar' })
  bar.appendChild(svgEl('rect', { ...shape, width, class: 'pm-gantt-group-bar-track' }))
  const done = (width * Math.min(group.progress ?? 0, 100)) / 100
  if (done > 0) {
    // As wide as it is tall at least, so a sliver of progress still reads as a rounded end.
    bar.appendChild(svgEl('rect', { ...shape, width: Math.max(done, height), class: 'pm-gantt-group-bar-fill' }))
  }
  const tooltip = svgEl('title', {})
  const progress = group.progress === null ? '' : ` · ${group.progress}%`
  tooltip.textContent = `${group.title}\n${span.start} → ${span.due}${progress}`
  bar.appendChild(tooltip)
  g.appendChild(bar)
}

/** Visits headings and tasks as they stand, top to bottom. */
export function inOrder(rows: GanttRows, onGroup: (row: GanttGroupRow) => void, onTask: (row: GanttRow) => void): void {
  let next = 0
  for (const task of rows.tasks) {
    while (next < rows.groups.length && rows.groups[next].row < task.row) onGroup(rows.groups[next++])
    onTask(task)
  }
  for (const group of rows.groups.slice(next)) onGroup(group)
}
