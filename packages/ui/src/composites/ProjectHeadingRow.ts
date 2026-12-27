import { type FlatTask, t } from '@dotpm/core'
import { IconButton } from '#primitives/IconButton'
import { ProgressBar } from '#primitives/ProgressBar'
import type { AvatarPerson } from '#primitives/AvatarStack'
import { AssigneesCell } from './cells/AssigneesCell'
import { SelectCell } from './cells/SelectCell'
import { renderFoldSlot } from './cells/TitleCell'
import { type ProjectGroup, type ProjectHeading, renderHeadingName, walkGroups } from './projectHeading'

/** A heading and the ids of the tasks it counts. */
export interface TableHeading extends ProjectHeading {
  taskIds: string[]
}

/**
 * Table rows under their headings, a project's or a value's. Within a group the rows keep the
 * order they came in, and all of them count, the ones a folded parent hides too.
 */
export function groupTableRows<R extends FlatTask & { guides: boolean[] }>(
  rows: R[],
  groups: ProjectGroup[],
  projectIdOf: (taskId: string) => string | undefined,
  collapsedIds: ReadonlySet<string>
): (R | TableHeading)[] {
  const byProject = new Map<string | undefined, R[]>()
  for (const row of rows) {
    const id = projectIdOf(row.task.id)
    const list = byProject.get(id)
    if (list) list.push(row)
    else byProject.set(id, [row])
  }
  const out: (R | TableHeading)[] = []
  const tasksOf = (group: ProjectGroup): R[] => byProject.get(group.id) ?? []
  walkGroups(groups, collapsedIds, tasksOf, (heading, under) => {
    out.push({ ...heading, taskIds: under.map((row) => row.task.id) })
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
  /** Who answers for the project, in the column of the people its tasks are assigned to. */
  owners?: AvatarPerson[]
  /** The checkbox for all of its tasks. Left out in a table without that column. */
  select?: { checked: boolean; mixed: boolean; onSelect: (checked: boolean) => void }
  /** Without actions the row only names the group; without `onOpen` there is nothing behind the name. */
  actions?: { onToggle: () => unknown; onOpen?: (event: MouseEvent) => unknown; onAdd?: () => unknown }
}

/** A heading in the table: the row folds its tasks, a project's name opens it. */
export class ProjectHeadingRow {
  el: HTMLTableRowElement

  constructor(tbody: HTMLElement, { heading, columns, owners, select, actions }: ProjectHeadingRowProps) {
    const { group, depth, collapsed } = heading
    this.el = tbody.createEl('tr', { cls: 'pm-table-row pm-table-row--group pm-table-heading-row' })
    this.el.dataset.groupId = group.id
    this.el.style.setProperty('--depth', String(depth))
    if (select) {
      new SelectCell(this.el, {
        checked: select.checked,
        mixed: select.mixed,
        label: t('table.selectGroup', { title: group.title }),
        onClick: (e) => select.onSelect((e.target as HTMLInputElement).checked)
      })
    }
    if (actions) {
      this.el.addClass('pm-table-heading-row--foldable')
      this.el.addEventListener('click', (e) => {
        if (!(e.target as HTMLElement).closest('.pm-table-cell-select')) actions.onToggle()
      })
    }
    for (const column of columns) {
      if (column === 'title') {
        const cell = this.el.createEl('td', { cls: 'pm-table-cell-title' })
        renderFoldSlot(cell, actions && { collapsed, onToggle: () => {} }, group.title)
        const nameEl = renderHeadingName(cell.createDiv('pm-table-title-inner'), heading, actions?.onOpen)
        const onAdd = actions?.onAdd
        if (onAdd) {
          new IconButton(nameEl)
            .setIcon('plus')
            .setTooltip(t('task.add'))
            .setRevealOnHover(true)
            .onClick((e) => {
              e.stopPropagation()
              onAdd()
            })
        }
        continue
      }
      if (column === 'assignees' && owners?.length) {
        new AssigneesCell(this.el, owners)
        continue
      }
      const cell = this.el.createEl('td', { cls: 'pm-table-cell' })
      if (column !== 'progress' || group.progress === null) continue
      cell.addClass('pm-table-cell-progress')
      new ProgressBar(cell).setValue(group.progress).setColor(group.color).setShowLabel(true)
    }
  }
}
