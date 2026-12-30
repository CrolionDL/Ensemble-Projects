import { clickTarget } from '../PMViewRouter'
import { markParents } from '../milestones'
import { type App, Notice } from 'obsidian'
import {
  type Task,
  getStatusConfig,
  dueUrgency,
  findTaskById,
  formatDateLong,
  isTerminalStatus,
  progressChoices,
  progressSource,
  shownProgress,
  stringifyCustomValue,
  type CustomFieldDef,
  type Project,
  totalLoggedHours,
  workCalendar,
  progressFixedReason,
  duePatch,
  t
} from '@dotpm/core'
import {
  safeAsync,
  TaskRow,
  AssigneesCell,
  CustomFieldCell,
  type CustomFieldValue,
  DueDateCell,
  MilestoneLineRow,
  PriorityCell,
  ProjectHeadingRow,
  ProgressCell,
  SelectCell,
  StatusCell,
  type TableHeading,
  TagsCell,
  TimeCell,
  TitleCell,
  VALUE_GROUP,
  renderProjectChip
} from '@dotpm/ui'
import { updateSelectCheckboxes, getSelectableIds, getVisibleTaskIds, offsetsOf } from './TableRenderer'
import type { TableContext, TableState, TableTreeRow } from './TableRenderer'
import { openTaskModal } from '#ui/ModalFactory'
import { attachTaskMenu } from '#ui/TaskContextMenu'
import { toggleCollapsed } from '../collapse'
import { linkedRefs } from '../linkedRefs'

/** A heading: the row folds its tasks, a project's name opens it. */
export function renderHeadingRow(tbody: HTMLElement, heading: TableHeading, ctx: TableContext): void {
  const { id } = heading.group
  const project = ctx.scope.projects.find((entry) => entry.id === id)
  // A value's heading is no project's, so its fold is kept with the first in view.
  const keeper = project ?? (id.startsWith(VALUE_GROUP) ? ctx.scope.primary : null)
  if (!keeper) return
  new ProjectHeadingRow(tbody, {
    heading,
    columns: ctx.columns,
    owners: project?.owners && linkedRefs(ctx.plugin.app, project.owners, project.filePath),
    select: {
      ...headingChecked(heading, ctx.state.selectedTaskIds),
      onSelect: (checked) => {
        for (const taskId of heading.taskIds) {
          if (checked) ctx.state.selectedTaskIds.add(taskId)
          else ctx.state.selectedTaskIds.delete(taskId)
        }
        updateSelectCheckboxes(ctx.state)
        ctx.onSelectionChange()
      }
    },
    actions: {
      onToggle: safeAsync(async () => {
        toggleCollapsed(ctx.plugin.settings, keeper, id)
        await ctx.plugin.saveSettings()
        await ctx.onRefresh()
      }),
      onOpen: project
        ? safeAsync((e: MouseEvent) => ctx.plugin.router.openProjectLink(project.filePath, clickTarget(e)))
        : undefined,
      onAdd: project ? () => openTaskModal(ctx.plugin, project, { onSave: () => ctx.onRefresh() }) : undefined
    }
  })
}

/** A milestone across the table: its name opens it, and it has the menu any task has. */
export function renderMilestoneLine(tbody: HTMLElement, id: string, ctx: TableContext): void {
  const project = ctx.scope.projectOf(id)
  const task = project && findTaskById(project, id)
  if (!project || !task) return
  const ofParent = ctx.scope.isParents(id)
  const { el } = new MilestoneLineRow(tbody, {
    task,
    statuses: ctx.scope.configOf(id).statuses,
    columnCount: ctx.columns.length + 1,
    project: ofParent || (ctx.scope.isMulti && ctx.groupField !== 'project') ? project.title : undefined,
    ofParent,
    onOpen: () => openTaskModal(ctx.plugin, project, { task, onSave: () => ctx.onRefresh() })
  })
  if (ofParent) markParents(el, ctx.scope)
  attachTaskMenu(el, task, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })
}

export function renderTaskRow(tbody: HTMLElement, flat: TableTreeRow, ctx: TableContext): void {
  const { task, depth } = flat
  // One row belongs to one project, so ownership is resolved here and used throughout.
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  const config = ctx.scope.configOf(task.id)
  const isDone = isTerminalStatus(task.status, config.statuses)
  const statusConfig = getStatusConfig(config.statuses, task.status)

  const { el: row } = new TaskRow(tbody, {
    taskId: task.id,
    depth,
    isDone,
    isArchived: !!task.archived,
    isSelected: ctx.state.selectedTaskId === task.id,
    startsGroup: flat.startsGroup,
    onRowClick: () => {
      ctx.state.selectedTaskId = task.id
      updateSelectedRow(ctx.state)
    }
  })

  // One of the project above stays out of what is done to several tasks at once.
  if (ctx.state.parentIds.has(task.id)) row.createEl('td', { cls: 'pm-table-cell pm-table-cell-select' })
  else renderSelectCell(row, task, ctx)

  const customFields = ctx.scope.customFields()
  for (const column of ctx.columns) {
    switch (column) {
      case 'title':
        renderTitleCell(row, flat, project, ctx)
        break
      case 'status':
        new StatusCell(row, {
          task,
          statuses: config.statuses,
          onChange: safeAsync(async (status) => {
            await ctx.plugin.store.updateTask(project, task.id, { status })
            await ctx.onRefresh()
          })
        })
        break
      case 'priority':
        new PriorityCell(row, {
          task,
          priorities: config.priorities,
          priorityIcons: config.priorityIcons,
          onChange: safeAsync(async (priority) => {
            await ctx.plugin.store.updateTask(project, task.id, { priority })
            await ctx.onRefresh()
          })
        })
        break
      case 'tags':
        new TagsCell(row, task.tags, ctx.plugin.settings.showTagColors)
        break
      case 'project':
        renderProjectChip(row.createEl('td', { cls: 'pm-table-cell' }), {
          title: project.title,
          color: project.color,
          onClick: safeAsync((e: MouseEvent) => ctx.plugin.router.openProjectLink(project.filePath, clickTarget(e)))
        })
        break
      case 'assignees':
        new AssigneesCell(row, linkedRefs(ctx.plugin.app, task.assignees, task.filePath ?? project.filePath))
        break
      case 'due':
        new DueDateCell(row, {
          task,
          urgency: dueUrgency(task, config.statuses),
          onSave: async (val) => {
            const patch = duePatch(task, val)
            await ctx.plugin.store.updateTask(project, task.id, patch)
            if (patch.start) new Notice(t('edit.startMoved', { date: formatDateLong(patch.start) }))
            await ctx.plugin.store.scheduleAfterChange(project, task.id)
            await ctx.onRefresh()
          }
        })
        break
      case 'workdays': {
        const cell = row.createEl('td', { cls: 'pm-table-cell pm-table-cell-workdays' })
        const left = isTerminalStatus(task.status, config.statuses)
          ? ''
          : workCalendar(ctx.plugin.settings).leftShort(task.due)
        cell.setText(left || '—')
        cell.toggleClass('pm-table-cell-workdays--over', left !== '' && dueUrgency(task, config.statuses) === 'overdue')
        break
      }
      case 'progress':
        new ProgressCell(row, {
          value: shownProgress(task, config),
          choices: progressChoices(task, config),
          fixedReason: progressFixedReason(task, config),
          mark: progressSource(task, config) === 'by-date' ? 'calendar-clock' : undefined,
          color: statusConfig?.color ?? 'var(--interactive-accent)',
          onSave: async (progress) => {
            await ctx.plugin.store.updateTask(project, task.id, { progress })
            await ctx.onRefresh()
          }
        })
        break
      case 'time':
        new TimeCell(row, { logged: totalLoggedHours(task), estimate: task.timeEstimate ?? 0 })
        break
      default: {
        const cf = customFields.find((field) => `cf:${field.id}` === column)
        const source = task.filePath ?? project.filePath
        new CustomFieldCell(row, cf ? customFieldValue(ctx.plugin.app, cf, task.customFields[cf.id], source) : EMPTY)
      }
    }
  }

  if (ctx.scope.isParents(task.id)) markParents(row, ctx.scope)
  attachTaskMenu(row, ctx.scope.whole(task), {
    plugin: ctx.plugin,
    project,
    onRefresh: ctx.onRefresh,
    onRename: () => startRename(row)
  })
}

function renderSelectCell(row: HTMLElement, task: Task, ctx: TableContext): void {
  new SelectCell(row, {
    checked: ctx.state.selectedTaskIds.has(task.id),
    onClick: (e) => {
      const cb = e.target as HTMLInputElement
      const checked = cb.checked
      if (e.shiftKey && ctx.state.lastCheckedTaskId) {
        const ids = getVisibleTaskIds(ctx.state).filter((id) => !ctx.state.parentIds.has(id))
        const curIdx = ids.indexOf(task.id)
        const lastIdx = ids.indexOf(ctx.state.lastCheckedTaskId)
        if (curIdx !== -1 && lastIdx !== -1) {
          const [from, to] = curIdx < lastIdx ? [curIdx, lastIdx] : [lastIdx, curIdx]
          for (let i = from; i <= to; i++) {
            if (checked) ctx.state.selectedTaskIds.add(ids[i])
            else ctx.state.selectedTaskIds.delete(ids[i])
          }
          updateSelectCheckboxes(ctx.state)
        }
      } else if (checked) {
        ctx.state.selectedTaskIds.add(task.id)
      } else {
        ctx.state.selectedTaskIds.delete(task.id)
      }
      ctx.state.lastCheckedTaskId = task.id
      updateHeadingCheckboxes(ctx.state)
      ctx.onSelectionChange()
    }
  })
}

function renderTitleCell(row: HTMLElement, flat: TableTreeRow, project: Project, ctx: TableContext): void {
  const { task } = flat
  new TitleCell(row, {
    task,
    treeGuides: ctx.showSubtreeConnections ? flat.guides : null,
    isLastChild: flat.isLastChild,
    nested: !flat.startsGroup,
    fold: task.subtasks.length
      ? {
          collapsed: ctx.collapsedIds.has(task.id),
          onToggle: safeAsync(async () => {
            toggleCollapsed(ctx.plugin.settings, project, task.id)
            await ctx.plugin.saveSettings()
            await ctx.onRefresh()
          })
        }
      : undefined,
    onTitleClick: () => {
      openTaskModal(ctx.plugin, project, {
        task: ctx.scope.whole(task),
        onSave: async () => {
          await ctx.onRefresh()
        }
      })
    },
    onTitleSave: async (title) => {
      await ctx.plugin.store.updateTask(project, task.id, { title })
      await ctx.onRefresh()
    },
    onAddSubtask: () => {
      openTaskModal(ctx.plugin, project, {
        parentId: task.id,
        onSave: async () => {
          await ctx.onRefresh()
        }
      })
    }
  })
}

const EMPTY: CustomFieldValue = { kind: 'text', text: '' }

const WIKILINK = /^\[\[.+\]\]$/

/** A person is shown as the avatars assignees get; any other value naming a note, as that note. */
function customFieldValue(app: App, cf: CustomFieldDef, val: unknown, sourcePath: string): CustomFieldValue {
  const values = (Array.isArray(val) ? val : [val]).map(stringifyCustomValue).filter(Boolean)
  if (cf.type === 'person') return { kind: 'people', people: linkedRefs(app, values, sourcePath) }
  if (cf.type === 'checkbox') return { kind: 'checkbox', checked: Boolean(val) }
  if (cf.type === 'url') return { kind: 'url', url: values.join(', ') }
  if (cf.type === 'date') return { kind: 'text', text: values.map((v) => formatDateLong(v) || v).join(', ') }
  if (values.some((v) => WIKILINK.test(v.trim()))) {
    return { kind: 'links', links: linkedRefs(app, values, sourcePath) }
  }
  return { kind: 'text', text: val !== undefined ? stringifyCustomValue(val) : '' }
}

/** How much of a heading's tasks is selected. */
function headingChecked(heading: TableHeading, selected: ReadonlySet<string>): { checked: boolean; mixed: boolean } {
  const count = heading.taskIds.filter((id) => selected.has(id)).length
  return { checked: count > 0 && count === heading.taskIds.length, mixed: count > 0 && count < heading.taskIds.length }
}

export function updateHeadingCheckboxes(state: TableState): void {
  if (!state.tableBody) return
  const headings = new Map(state.visibleRows.flatMap((row) => ('group' in row ? [[row.group.id, row] as const] : [])))
  for (const row of Array.from(state.tableBody.querySelectorAll<HTMLElement>('tr[data-group-id]'))) {
    const heading = headings.get(row.dataset.groupId ?? '')
    const box = row.querySelector<HTMLInputElement>('.pm-select-checkbox')
    if (!heading || !box) continue
    const { checked, mixed } = headingChecked(heading, state.selectedTaskIds)
    box.checked = checked
    box.indeterminate = mixed
  }
}

export function updateSelectAllCheckbox(state: TableState): void {
  if (!state.tableBody) return
  const wrapper = state.tableBody.closest('.pm-table-wrapper')
  if (!wrapper) return
  const selectAllCb = wrapper.querySelector<HTMLInputElement>('.pm-select-all-checkbox')
  if (!selectAllCb) return
  const ids = getSelectableIds(state)
  if (ids.length === 0) {
    selectAllCb.checked = false
    selectAllCb.indeterminate = false
  } else if (ids.every((id) => state.selectedTaskIds.has(id))) {
    selectAllCb.checked = true
    selectAllCb.indeterminate = false
  } else if (ids.some((id) => state.selectedTaskIds.has(id))) {
    selectAllCb.checked = false
    selectAllCb.indeterminate = true
  } else {
    selectAllCb.checked = false
    selectAllCb.indeterminate = false
  }
}

/** Puts a row's name up for editing. */
export function startRename(row: Element): void {
  row.querySelector<HTMLElement>('.pm-task-rename')?.click()
}

export function updateSelectedRow(state: TableState): void {
  if (!state.tableBody) return
  state.tableBody.querySelectorAll('.pm-table-row--selected').forEach((r) => r.removeClass('pm-table-row--selected'))
  if (!state.selectedTaskId) return

  let row = state.tableBody.querySelector(`tr[data-task-id="${state.selectedTaskId}"]`)
  if (!row && state.wrapper && state.renderWindow) {
    // Row is outside the virtual window: scroll it into range and re-render.
    const idx = state.visibleRows.findIndex((row) => 'task' in row && row.task.id === state.selectedTaskId)
    if (idx === -1) return
    const thead = state.wrapper.querySelector('thead')
    const headerHeight = thead?.instanceOf(HTMLElement) ? thead.offsetHeight : 0
    state.wrapper.scrollTop = Math.max(0, offsetsOf(state)[idx] + headerHeight - state.wrapper.clientHeight / 2)
    state.renderWindow()
    row = state.tableBody.querySelector(`tr[data-task-id="${state.selectedTaskId}"]`)
  }
  if (row) {
    row.addClass('pm-table-row--selected')
    ;(row as HTMLElement).scrollIntoView({ block: 'nearest' })
  }
}
