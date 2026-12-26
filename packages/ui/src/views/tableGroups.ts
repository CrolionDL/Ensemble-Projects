import { type FlatTask, type GroupState, filterFieldLabel, t, valueKey } from '@dotpm/core'
import { valueOptions, type FilterSetup } from '../composites/ViewHeader/filterPopover'
import { groupTableRows, type TableHeading } from '../composites/ProjectHeadingRow'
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

interface Row extends FlatTask {
  guides: boolean[]
  startsGroup: boolean
}

/**
 * The rows under the headings of `field`. A task goes where its own value says and takes its
 * subtasks along. One with several values goes under all of them together, "A, B", since a
 * task listed twice would be counted and selected twice.
 */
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

  const options = valueOptions(setup, field).map((option) => ({
    ...option,
    key: valueKey(field, option.id, setup.ctx)
  }))
  const groups = new Map<string, { group: ProjectGroup; rank: number }>()
  const groupOf = new Map<string, string>()
  let current = ''
  for (const row of rows) {
    if (row.startsGroup) {
      const keys = [...new Set(groupValues(row.task, field, setup).map((value) => valueKey(field, value, setup.ctx)))]
      const found = keys
        .map((key) => {
          const at = options.findIndex((option) => option.key === key)
          return { key, at: at < 0 ? options.length : at, label: options[at]?.label ?? key, color: options[at]?.color }
        })
        .sort((a, b) => a.at - b.at)
      current = `${VALUE_GROUP}${field}:${found.map(({ key }) => key).join('\n')}`
      if (!groups.has(current)) {
        const title = found.length
          ? found.map(({ label }) => label).join(t('group.join'))
          : t('group.none', { field: filterFieldLabel(field, setup.ctx.customFields) })
        // Single values in the field's order, then the combinations, then the tasks without any.
        const rank = !found.length ? Infinity : found[0].at + (found.length > 1 ? options.length + 1 : 0)
        const color = (found.length === 1 && found[0].color) || 'var(--text-faint)'
        groups.set(current, { group: { id: current, title, color, parentId: null, progress: null }, rank })
      }
    }
    groupOf.set(row.task.id, current)
  }
  const ordered = [...groups.values()]
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank))
    .map(({ group }) => group)
  return groupTableRows(rows, ordered, (id) => groupOf.get(id), collapsedIds)
}
