import { type FlatTask, type GroupState, type Task, filterFieldLabel, t, valueKey } from '@dotpm/core'
import { valueOptions, type FilterSetup } from '../composites/ViewHeader/filterPopover'
import { groupTableRows, type TableHeading } from '../composites/ProjectHeadingRow'
import type { GanttGroup } from '../gantt/groups'
import type { ProjectGroup } from '../composites/projectHeading'
import { groupValues, groupableFields } from './boardColumns'

export const NO_GROUPS = 'none'

/** What the headings of a group by value are folded under, apart from the ids of projects and tasks. */
export const VALUE_GROUP = 'group:'

/** The fields a table can head its tasks by: a board's, the project first. */
export function tableGroupFields(setup: FilterSetup): string[] {
  const fields = groupableFields(setup)
  return fields.includes('project') ? ['project', ...fields.filter((id) => id !== 'project')] : fields
}

/** The field the table groups by: the saved one while this scope offers it, else its projects when there are several. */
export function tableGroupField(setup: FilterSetup, group: GroupState): string {
  const fields = tableGroupFields(setup)
  const saved = group.table
  if (saved === NO_GROUPS || (saved && fields.includes(saved))) return saved
  return fields.includes('project') ? 'project' : NO_GROUPS
}

/**
 * Which of a field's headings each task goes under, and the headings in order. One with several
 * values goes under all of them together, "A, B", since a task listed twice would be counted
 * and selected twice.
 */
export function groupByValue(
  tasks: Task[],
  field: string,
  setup: FilterSetup
): { groups: ProjectGroup[]; groupOf: Map<string, string> } {
  const options = valueOptions(setup, field).map((option) => ({
    ...option,
    key: valueKey(field, option.id, setup.ctx)
  }))
  const groups = new Map<string, { group: ProjectGroup; rank: number }>()
  const groupOf = new Map<string, string>()
  for (const task of tasks) {
    const keys = [...new Set(groupValues(task, field, setup).map((value) => valueKey(field, value, setup.ctx)))]
    const found = keys
      .map((key) => {
        const at = options.findIndex((option) => option.key === key)
        return { key, at: at < 0 ? options.length : at, label: options[at]?.label ?? key, color: options[at]?.color }
      })
      .sort((a, b) => a.at - b.at)
    const id = `${VALUE_GROUP}${field}:${found.map(({ key }) => key).join('\n')}`
    groupOf.set(task.id, id)
    if (groups.has(id)) continue
    const title = found.length
      ? found.map(({ label }) => label).join(t('group.join'))
      : t('group.none', { field: filterFieldLabel(field, setup.ctx.customFields) })
    // Single values in the field's order, then the combinations, then the tasks without any.
    const rank = !found.length ? Infinity : found[0].at + (found.length > 1 ? options.length + 1 : 0)
    const color = (found.length === 1 && found[0].color) || 'var(--text-faint)'
    groups.set(id, { group: { id, title, color, parentId: null, progress: null }, rank })
  }
  const ordered = [...groups.values()]
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank))
    .map(({ group }) => group)
  return { groups: ordered, groupOf }
}

interface Row extends FlatTask {
  guides: boolean[]
  startsGroup: boolean
}

/** The rows under the headings of `field`. A task goes where its own value says and takes its subtasks along. */
export function headTableRows<R extends Row>(
  rows: R[],
  field: string,
  setup: FilterSetup,
  projects: ProjectGroup[],
  projectIdOf: (taskId: string) => string | undefined,
  collapsedIds: ReadonlySet<string>
): (R | TableHeading)[] {
  if (field === NO_GROUPS) return rows
  if (field === 'project') return groupTableRows(rows, projects, projectIdOf, collapsedIds)

  const tops = rows.filter((row) => row.startsGroup).map((row) => row.task)
  const { groups, groupOf } = groupByValue(tops, field, setup)
  let current = ''
  for (const row of rows) {
    if (row.startsGroup) current = groupOf.get(row.task.id) ?? ''
    groupOf.set(row.task.id, current)
  }
  return groupTableRows(rows, groups, (id) => groupOf.get(id), collapsedIds)
}

/** The timeline's tasks under the same headings, each project's given in its own group. */
export function headGanttGroups(projects: GanttGroup[], field: string, setup: FilterSetup): GanttGroup[] {
  if (field === 'project') return projects
  const tasks = projects.flatMap((project) => project.tasks)
  if (field === NO_GROUPS) return [{ id: '', title: '', color: '', parentId: null, progress: null, tasks }]
  const { groups, groupOf } = groupByValue(tasks, field, setup)
  return groups.map((group) => ({ ...group, tasks: tasks.filter((task) => groupOf.get(task.id) === group.id) }))
}
