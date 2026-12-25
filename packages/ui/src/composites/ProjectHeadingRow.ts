import type { FlatTask } from '@dotpm/core'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { ProgressBar } from '#primitives/ProgressBar'
import { type ProjectGroup, type ProjectHeading, renderHeadingName, walkGroups } from './projectHeading'

/**
 * Table rows under a heading per project once there are several. Within a project the rows
 * keep the order they came in, and all of them count, the ones a folded parent hides too.
 */
export function groupTableRows<R extends FlatTask & { guides: boolean[] }>(
  rows: R[],
  groups: ProjectGroup[],
  projectIdOf: (taskId: string) => string | undefined,
  collapsedIds: ReadonlySet<string>
): (R | ProjectHeading)[] {
  if (groups.length < 2) return rows
  const byProject = new Map<string | undefined, R[]>()
  for (const row of rows) {
    const id = projectIdOf(row.task.id)
    const list = byProject.get(id)
    if (list) list.push(row)
    else byProject.set(id, [row])
  }
  const out: (R | ProjectHeading)[] = []
  const tasksOf = (group: ProjectGroup): R[] => byProject.get(group.id) ?? []
  walkGroups(groups, collapsedIds, tasksOf, (heading) => {
    out.push(heading)
    if (heading.collapsed) return
    const indent = heading.depth + 1
    for (const row of tasksOf(heading.group)) {
      // A top-level task has no connector, so none is drawn from the heading to it.
      const guides = row.guides.length ? [...Array.from<boolean>({ length: indent }).fill(false), ...row.guides] : []
      out.push({ ...row, depth: row.depth + indent, guides })
    }
  })
  return out
}

export interface ProjectHeadingRowProps {
  heading: ProjectHeading
  /** The table's columns, in order, title included. */
  columns: string[]
  /** The table has a checkbox column to leave blank. */
  selectable: boolean
  /** Without actions the row only names the project. */
  actions?: { onToggle: () => unknown; onOpen: (event: MouseEvent) => unknown }
}

/** A project's heading in the table: the row folds its tasks, its name opens it. */
export class ProjectHeadingRow {
  el: HTMLTableRowElement

  constructor(tbody: HTMLElement, { heading, columns, selectable, actions }: ProjectHeadingRowProps) {
    const { group, depth, collapsed } = heading
    this.el = tbody.createEl('tr', { cls: 'pm-table-row pm-table-row--group pm-table-heading-row' })
    this.el.dataset.projectId = group.id
    this.el.style.setProperty('--depth', String(depth))
    if (selectable) this.el.createEl('td', { cls: 'pm-table-cell-select' })
    const expand = this.el.createEl('td', { cls: 'pm-table-cell-expand' })
    if (actions) {
      this.el.addClass('pm-table-heading-row--foldable')
      new CollapseToggle(expand, { collapsed, onToggle: () => {}, subject: group.title })
      this.el.addEventListener('click', () => actions.onToggle())
    }
    for (const column of columns) {
      if (column === 'title') {
        const inner = this.el.createEl('td', { cls: 'pm-table-cell-title' }).createDiv('pm-table-title-inner')
        renderHeadingName(inner, heading, actions?.onOpen)
        continue
      }
      const cell = this.el.createEl('td', { cls: 'pm-table-cell' })
      if (column !== 'progress' || group.progress === null) continue
      cell.addClass('pm-table-cell-progress')
      new ProgressBar(cell).setValue(group.progress).setColor(group.color).setShowLabel(true)
    }
  }
}
