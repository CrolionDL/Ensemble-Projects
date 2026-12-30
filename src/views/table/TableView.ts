import { Notice, type KeymapEventHandler, type Scope } from 'obsidian'
import { MILESTONE_ROWS, type MilestoneShow } from '../milestones'
import { confirmDeleteTasks } from '#ui/confirmDelete'
import { confirmDialog } from '#ui/ModalFactory'
import type PMPlugin from '#main'
import {
  ReadableError,
  makeDefaultGroup,
  t,
  tn,
  type GroupState,
  type TaskQuery,
  type Project,
  type SortRule,
  type ViewFields,
  shownFields
} from '@dotpm/core'
import { personKeyer, type ProjectScope } from '#store'
import { safeAsync, tableGroupField } from '@dotpm/ui'
import type { SubView } from '../SubView'
import { collapsedTaskIds } from '../collapse'
import {
  getSelectableIds,
  renderTable,
  refreshTableBody,
  handleTableKeyDown,
  ROW_HEIGHT_ESTIMATE
} from './TableRenderer'
import type { TableState } from './TableRenderer'
import { updateSelectAllCheckbox } from './TableRow'
import { renderBulkActionBar } from './BulkActionBar'
import { type BulkEdit, planBulkEdit } from './bulkEdits'
import type { BulkAction } from './BulkActionBar'

const TABLE_KEYS = ['Escape', 'ArrowDown', 'ArrowUp', 'j', 'k', 'Enter', 'e', 'F2', 'Delete', 'Backspace']

const MAX_NAMED = 5

/** The change a bulk action makes to a task's own values, or null where it does something else. */
function bulkEditOf(action: BulkAction): BulkEdit | null {
  switch (action.type) {
    case 'set-status':
      return { status: action.status }
    case 'set-priority':
      return { priority: action.priority }
    case 'set-progress':
      return { progress: action.progress }
    case 'set-due-date':
      return { due: action.due }
    default:
      return null
  }
}

export class TableView implements SubView {
  private state: TableState
  private pendingScrollTop: number | null = null
  private keyHandlers: KeymapEventHandler[]

  constructor(
    private container: HTMLElement,
    private scope: ProjectScope,
    private plugin: PMPlugin,
    private onRefresh: () => Promise<void>,
    query: TaskQuery,
    sort: SortRule[],
    private onSortChange: () => void,
    private keyScope: Scope,
    private fields: ViewFields,
    private onFieldsChange: () => void,
    private group: GroupState = makeDefaultGroup(),
    private milestones: MilestoneShow = MILESTONE_ROWS
  ) {
    this.state = {
      sort,
      query,
      selectedTaskId: null,
      selectedTaskIds: new Set(),
      lastCheckedTaskId: null,
      tableBody: null,
      wrapper: null,
      visibleRows: [],
      parentIds: new Set(),
      rowHeight: ROW_HEIGHT_ESTIMATE,
      heights: new Map(),
      offsets: null,
      width: 0,
      calibrating: false,
      resizeObserver: null,
      windowStart: -1,
      windowEnd: -1,
      renderWindow: null
    }
    this.keyHandlers = TABLE_KEYS.map((key) =>
      keyScope.register([], key, (e) => {
        handleTableKeyDown(e, this.makeTableContext())
      })
    )
  }

  getScrollTop(): number {
    const wrapper = this.container.querySelector('.pm-table-wrapper')
    return wrapper?.scrollTop ?? 0
  }

  setPendingScrollTop(top: number): void {
    this.pendingScrollTop = top
  }

  render(): void {
    this.state.tableBody = null
    this.container.empty()
    this.container.addClass('pm-table-view')

    const ctx = this.makeTableContext()
    renderTable(ctx)
    renderBulkActionBar({ ctx, onAction: safeAsync((a) => this.handleBulkAction(a)) })

    if (this.pendingScrollTop !== null) {
      const wrapper = this.container.querySelector('.pm-table-wrapper')
      if (wrapper) {
        wrapper.scrollTop = this.pendingScrollTop
        // Synchronously, rather than waiting on the scroll event's animation frame.
        this.state.renderWindow?.()
      }
      this.pendingScrollTop = null
    }
  }

  destroy(): void {
    for (const handler of this.keyHandlers) this.keyScope.unregister(handler)
    this.keyHandlers = []
    this.state.resizeObserver?.disconnect()
    this.state.resizeObserver = null
  }

  refresh(): void {
    this.doRefreshTable()
    this.updateBulkBar()
  }

  private doRefreshTable(): void {
    if (this.state.tableBody) {
      refreshTableBody(this.makeTableContext())
    } else {
      this.render()
    }
  }

  async handleBulkAction(action: BulkAction): Promise<void> {
    const ids = [...this.state.selectedTaskIds]
    if (!ids.length) return

    // A selection can span projects, and every mutator takes one. Each project's share
    // of the selection goes in its own call, so each still saves once.
    const groups = this.scope.groupByProject(ids)
    let agreed: string[] | null = null
    try {
      if (action.type === 'delete') {
        const listed = new Set(getSelectableIds(this.state))
        const hidden = ids.filter((id) => !listed.has(id)).length
        agreed = await confirmDeleteTasks(this.plugin, groups, hidden)
        if (!agreed) return
      }
      const edit = bulkEditOf(action)
      if (edit) {
        if (!(await this.applyBulkEdit(groups, edit))) return
      } else {
        for (const [i, { project, taskIds }] of groups.entries()) {
          await this.applyBulkAction(action, project, taskIds, agreed?.[i])
        }
      }
      switch (action.type) {
        case 'set-parent':
          new Notice(tn('table.movedTasksUnderParent', ids.length))
          break
        case 'remove-parent':
          new Notice(tn('table.movedTasksToTopLevel', ids.length))
          break
        case 'archive':
          new Notice(tn('table.archivedTasks', ids.length))
          break
        case 'unarchive':
          new Notice(tn('table.unarchivedTasks', ids.length))
          break
      }
      this.state.selectedTaskIds.clear()
      await this.onRefresh()
    } catch (err) {
      console.error('Bulk action failed', err)
      new Notice(err instanceof ReadableError ? err.message : t('bulk.failed'))
      await this.onRefresh()
    }
  }

  /**
   * Each task by its own project's rules. Where that leaves some out, or moves more than was
   * asked, it is said first. False when nothing was changed.
   */
  private async applyBulkEdit(groups: { project: Project; taskIds: string[] }[], edit: BulkEdit): Promise<boolean> {
    const { store, app } = this.plugin
    const { jobs, taken, skipped, startsMoved } = planBulkEdit(groups, edit, (project) => store.configFor(project))
    if (skipped.length || startsMoved.length) {
      const reasons = [...new Set(skipped.map(({ reason }) => reason))].map((reason) => {
        const titles = skipped.filter((entry) => entry.reason === reason).map(({ task }) => task.title)
        const names = titles.slice(0, MAX_NAMED).join(t('report.auto.nameSeparator'))
        const more = titles.length > MAX_NAMED ? '…' : ''
        return t('bulk.skipped', { count: titles.length, reason, names: names + more })
      })
      const lines = [taken ? tn('bulk.taken', taken) : t('bulk.takenNone'), ...reasons]
      if (startsMoved.length) lines.push(tn('bulk.startsMoved', startsMoved.length))
      if (!taken) {
        new Notice(lines.join('\n'), 10_000)
        return false
      }
      if (!(await confirmDialog(app, lines.join('\n'), t('bulk.apply'), false))) return false
    }
    for (const { project, patches } of jobs) {
      await store.updateTasks(project, [...patches.keys()], (task) => patches.get(task.id) ?? null)
      if (edit.due === undefined) continue
      for (const id of patches.keys()) await store.scheduleAfterChange(project, id)
    }
    return true
  }

  private async applyBulkAction(action: BulkAction, project: Project, ids: string[], agreed?: string): Promise<void> {
    switch (action.type) {
      case 'set-assignee':
        if (action.assignee === '') {
          await this.plugin.store.updateTasks(project, ids, { assignees: [] })
        } else {
          await this.bulkAddToArray(project, ids, 'assignees', action.assignee)
        }
        break
      case 'set-tag':
        if (action.tag === '') {
          await this.plugin.store.updateTasks(project, ids, { tags: [] })
        } else {
          await this.bulkAddToArray(project, ids, 'tags', action.tag)
        }
        break
      case 'set-parent':
        await this.plugin.store.moveTasks(project, ids, action.parentId)
        break
      case 'remove-parent':
        await this.plugin.store.moveTasks(project, ids, null)
        break
      case 'archive':
        for (const id of ids) {
          await this.plugin.store.archiveTask(project, id)
        }
        break
      case 'unarchive':
        for (const id of ids) {
          await this.plugin.store.unarchiveTask(project, id)
        }
        break
      case 'delete':
        await this.plugin.store.deleteTasks(project, ids, agreed)
        break
    }
  }

  private async bulkAddToArray(
    project: Project,
    ids: string[],
    field: 'assignees' | 'tags',
    value: string
  ): Promise<void> {
    await this.plugin.store.updateTasks(project, ids, (task) =>
      task[field].includes(value) ? null : { [field]: [...task[field], value] }
    )
  }

  private updateBulkBar(): void {
    const ctx = this.makeTableContext()
    renderBulkActionBar({ ctx, onAction: safeAsync((a) => this.handleBulkAction(a)) })
  }

  private makeTableContext() {
    const config = this.scope.config
    const groupSetup = this.scope.filterSetup(this.state.query.filter, personKeyer(this.plugin.app))
    const groupField = tableGroupField(groupSetup, this.group)
    const columns = shownFields(this.fields, 'table', this.scope.fieldCatalog())
    // Without headings to say it, each row names its project.
    if (this.scope.isMulti && groupField !== 'project') columns.splice(1, 0, 'project')
    return {
      container: this.container,
      scope: this.scope,
      plugin: this.plugin,
      statuses: config.statuses,
      priorities: config.priorities,
      priorityIcons: config.priorityIcons,
      showSubtreeConnections: config.showSubtreeConnections,
      lineBorders: config.lineBorders,
      collapsedIds: collapsedTaskIds(this.plugin.settings, this.scope.projects),
      columns,
      groupField,
      groupSetup,
      milestones: this.milestones,
      fields: this.fields,
      state: this.state,
      onRefresh: this.onRefresh,
      onSelectionChange: () => {
        updateSelectAllCheckbox(this.state)
        this.updateBulkBar()
      },
      onBulkDelete: safeAsync(() => this.handleBulkAction({ type: 'delete' })),
      onSortChange: this.onSortChange,
      onFieldsChange: this.onFieldsChange
    }
  }
}
