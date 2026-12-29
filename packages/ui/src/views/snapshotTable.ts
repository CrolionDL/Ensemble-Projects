import {
  type CustomFieldDef,
  type FlatTask,
  applyTaskFilterFlat,
  dueUrgency,
  flattenTasks,
  formatDateLong,
  getStatusConfig,
  isQueryActive,
  liftMilestones,
  milestoneLinesFit,
  milestoneMode,
  isTerminalStatus,
  columnWidth,
  shownFields,
  stringifyCustomValue,
  totalLoggedHours,
  viewFieldLabel
} from '@dotpm/core'
import { ProjectHeadingRow } from '../composites/ProjectHeadingRow'
import { TaskRow } from '../composites/TaskRow'
import { AssigneesCell } from '../composites/cells/AssigneesCell'
import { CustomFieldCell, type CustomFieldValue } from '../composites/cells/CustomFieldCell'
import { DueDateCell } from '../composites/cells/DueDateCell'
import { PriorityCell } from '../composites/cells/PriorityCell'
import { ProgressCell } from '../composites/cells/ProgressCell'
import { StatusCell } from '../composites/cells/StatusCell'
import { TagsCell } from '../composites/cells/TagsCell'
import { TimeCell } from '../composites/cells/TimeCell'
import { TitleCell } from '../composites/cells/TitleCell'
import { childTreeGuides } from '../composites/treeGuides'
import {
  allTasks,
  configOf,
  customFieldColumns,
  fieldCatalogOf,
  filterContextOf,
  filterSetupOf,
  mergedConfig,
  personOf,
  projectOf,
  queryOf,
  isMulti,
  type ViewModel
} from './model'
import { MilestoneLineRow } from '../composites/MilestoneLineRow'
import { compareToLine, drawLines, linesAmong, splitMilestones } from './milestoneLines'
import { compareTasks } from './tableSort'
import { headTableRows, tableGroupField } from './tableGroups'

interface TreeRow extends FlatTask {
  guides: boolean[]
  isLastChild: boolean
  startsGroup: boolean
}

const noop = (): void => {}
const noSave = async (): Promise<void> => {}

/**
 * Filtered, sorted, tree-ordered rows. A filter can promote a task whose parent was
 * filtered out to the top level; it keeps its depth for indentation.
 */
function orderedRows(model: ViewModel, asLines: boolean): { rows: TreeRow[]; lineIds: Set<string> } {
  const config = mergedConfig(model)
  const query = queryOf(model, 'table')
  const { showArchived } = query.filter
  const all = allTasks(model)
  const split = asLines ? splitMilestones(all, showArchived) : { tasks: all, lines: [] }
  const tasks = query.hideMilestones
    ? liftMilestones(split.tasks, (task) => showArchived || !task.archived)
    : split.tasks
  const hasActiveFilter = isQueryActive(query)
  const matching = applyTaskFilterFlat(flattenTasks(tasks), query, filterContextOf(model))
  const lines = linesAmong(split.lines, matching, hasActiveFilter, (id) => projectOf(model, id)?.id)
  const lineIds = new Set(lines.map(({ task }) => task.id))
  const flat = [...matching, ...lines]
  const filteredIds = new Set(flat.map((f) => f.task.id))

  const childrenByParent = new Map<string | null, FlatTask[]>()
  for (const f of flat) {
    const bucket = f.parentId === null || (hasActiveFilter && !filteredIds.has(f.parentId)) ? null : f.parentId
    const list = childrenByParent.get(bucket) ?? []
    list.push(f)
    childrenByParent.set(bucket, list)
  }
  for (const list of childrenByParent.values()) {
    list.sort(
      (a, b) =>
        compareToLine(a.task, b.task, (task) => lineIds.has(task.id), model.sort[0]?.dir ?? 'asc') ??
        compareTasks(a.task, b.task, model.sort, config.statuses, config.priorities)
    )
  }

  const rows: TreeRow[] = []
  const add = (parentId: string | null, trail: boolean[]): void => {
    const items = childrenByParent.get(parentId)
    if (!items) return
    items.forEach((item, i) => {
      const isLastChild = i === items.length - 1
      rows.push({ ...item, guides: padGuides(trail, item.depth), isLastChild, startsGroup: parentId === null })
      add(item.task.id, childTreeGuides(trail, isLastChild))
    })
  }
  add(null, [])
  return { rows, lineIds }
}

/** The rows a page lists, with every milestone it shows as a row. */
export const tableRows = (model: ViewModel): TreeRow[] => orderedRows(model, false).rows

function padGuides(trail: boolean[], depth: number): boolean[] {
  if (trail.length >= depth) return trail.slice(0, depth)
  return [...Array.from<boolean>({ length: depth - trail.length }).fill(false), ...trail]
}

function customFieldValue(model: ViewModel, cf: CustomFieldDef, val: unknown): CustomFieldValue {
  const values = (Array.isArray(val) ? val : [val]).map(stringifyCustomValue).filter(Boolean)
  if (cf.type === 'person') return { kind: 'people', people: values.map((raw) => personOf(model, raw)) }
  if (cf.type === 'checkbox') return { kind: 'checkbox', checked: Boolean(val) }
  if (cf.type === 'url') return { kind: 'url', url: values.join(', ') }
  if (cf.type === 'date') return { kind: 'text', text: values.map((v) => formatDateLong(v) || v).join(', ') }
  return { kind: 'text', text: val !== undefined ? stringifyCustomValue(val) : '' }
}

/** The table view without any way to change it: no selection, no editing, no actions. */
export function renderSnapshotTable(container: HTMLElement, model: ViewModel): HTMLElement {
  const config = mergedConfig(model)
  const customFields = customFieldColumns(model)
  const columns = shownFields(model.fields, 'table', fieldCatalogOf(model))

  const wrapper = container.createDiv('pm-table-wrapper')
  wrapper.setAttr('data-borders', model.settings.lineBorders)
  const table = wrapper.createEl('table', { cls: 'pm-table' })
  const hrow = table.createEl('thead').createEl('tr')

  for (const id of columns) {
    const th = hrow.createEl('th', { text: viewFieldLabel(id, customFields) })
    const width = columnWidth(model.fields, id)
    const titleMin = id === 'title' ? model.fields.table?.widths?.title : undefined
    if (width !== undefined) th.setCssStyles({ width: `${width}px`, minWidth: `${width}px` })
    else if (titleMin !== undefined) th.setCssStyles({ minWidth: `${titleMin}px` })
    const rank = model.sort.findIndex((rule) => rule.key === id)
    if (rank >= 0) {
      const indicator = th.createSpan({
        text: model.sort[rank].dir === 'asc' ? ' \u2191' : ' \u2193',
        cls: 'pm-sort-indicator'
      })
      if (model.sort.length > 1) indicator.createEl('sup', { text: String(rank + 1) })
    }
  }

  const tbody = table.createEl('tbody')
  const groups = model.projects.map((project) => ({
    id: project.id,
    title: project.title,
    color: project.color,
    parentId: project.parentId ?? null,
    progress: project.progress ?? null
  }))
  const projectIdOf = (taskId: string): string | undefined => projectOf(model, taskId)?.id
  const setup = filterSetupOf(model)
  const by = tableGroupField(setup, model.group)
  const asLines = milestoneMode('table', model.milestones) === 'lines' && milestoneLinesFit(model.sort, by)
  const { rows, lineIds } = orderedRows(model, asLines)
  for (const flat of drawLines(headTableRows(rows, by, setup, groups, projectIdOf, new Set()), lineIds)) {
    if ('line' in flat) {
      const project = projectOf(model, flat.line.id)
      new MilestoneLineRow(tbody, {
        task: flat.line,
        statuses: configOf(model, flat.line.id).statuses,
        columnCount: columns.length,
        project: isMulti(model) && by !== 'project' ? project?.title : undefined
      })
      continue
    }
    if ('group' in flat) {
      new ProjectHeadingRow(tbody, { heading: flat, columns })
      continue
    }
    const { task, depth } = flat
    const ownConfig = configOf(model, task.id)
    const isDone = isTerminalStatus(task.status, ownConfig.statuses)
    const statusConfig = getStatusConfig(config.statuses, task.status)

    const { el: row } = new TaskRow(tbody, {
      taskId: task.id,
      depth,
      isDone,
      isArchived: task.archived === true,
      isSelected: false,
      startsGroup: flat.startsGroup,
      onRowClick: noop
    })
    for (const id of columns) {
      switch (id) {
        case 'title':
          new TitleCell(row, {
            task,
            treeGuides: model.settings.showSubtreeConnections ? flat.guides : null,
            isLastChild: flat.isLastChild,
            nested: !flat.startsGroup,
            fold: task.subtasks.length ? { collapsed: false, onToggle: noop } : undefined,
            onTitleClick: noop,
            onTitleSave: noSave,
            onAddSubtask: noop
          })
          break
        case 'status':
          new StatusCell(row, { task, statuses: config.statuses, onChange: noop })
          break
        case 'priority':
          new PriorityCell(row, {
            task,
            priorities: config.priorities,
            priorityIcons: model.settings.priorityIcons,
            onChange: noop
          })
          break
        case 'tags':
          new TagsCell(row, task.tags, model.settings.showTagColors)
          break
        case 'assignees':
          new AssigneesCell(
            row,
            task.assignees.map((raw) => personOf(model, raw))
          )
          break
        case 'due':
          new DueDateCell(row, { task, urgency: dueUrgency(task, ownConfig.statuses), onSave: noSave })
          break
        case 'progress':
          new ProgressCell(row, {
            value: task.progress,
            color: statusConfig?.color ?? 'var(--interactive-accent)',
            onSave: noSave
          })
          break
        case 'time':
          new TimeCell(row, { logged: totalLoggedHours(task), estimate: task.timeEstimate ?? 0 })
          break
        default: {
          const cf = customFields.find((field) => `cf:${field.id}` === id)
          new CustomFieldCell(
            row,
            cf ? customFieldValue(model, cf, task.customFields[cf.id]) : { kind: 'text', text: '' }
          )
        }
      }
    }
  }
  return wrapper
}

export function visibleTaskCount(model: ViewModel): number {
  return tableRows(model).length
}
