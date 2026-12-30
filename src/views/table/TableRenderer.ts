import type PMPlugin from '#main'
import { attachColumnResize } from '../columnResize'
import {
  type TaskQuery,
  type SortKey,
  type SortRule,
  MAX_SORT_RULES,
  type LineBorders,
  type PriorityConfig,
  type PriorityIconSet,
  type StatusConfig,
  type FlatTask,
  type Task,
  type ViewFields,
  SORT_KEYS,
  columnWidth,
  arrangedFields,
  setFields,
  tidyFields,
  viewFieldLabel,
  flattenTasks,
  findTaskById,
  applyTaskFilterFlat,
  isQueryActive,
  leavesOut,
  liftMilestones,
  milestoneLinesFit,
  t
} from '@dotpm/core'
import { personKeyer, type ProjectScope } from '#store'
import {
  type FilterSetup,
  type MilestoneLine,
  type TableHeading,
  renderAddButton,
  childTreeGuides,
  compareTasks,
  compareToLine,
  drawLines,
  linesAmong,
  splitMilestones,
  headTableRows
} from '@dotpm/ui'
import { confirmDeleteTasks } from '#ui/confirmDelete'
import { openTaskModal } from '#ui/ModalFactory'
import { openAddTask } from '../addTask'
import { type MilestoneShow, isDivider, parentMilestones } from '../milestones'
import { projectGroups } from '../projectGroups'
import {
  renderHeadingRow,
  renderMilestoneLine,
  renderTaskRow,
  startRename,
  updateSelectedRow,
  updateHeadingCheckboxes,
  updateSelectAllCheckbox
} from './TableRow'

/** A display row plus what the tree connectors need to know about its siblings. */
export interface TableTreeRow extends FlatTask {
  /** One entry per indent column: does an ancestor at that column still have rows below it. */
  guides: boolean[]
  isLastChild: boolean
  /** Top of the display list, including a match whose parent was filtered out. */
  startsGroup: boolean
}

/** What the table lists: a task, the heading of a group, or a milestone drawn across it. */
export type TableEntry = TableTreeRow | TableHeading | MilestoneLine

export interface TableState {
  sort: SortRule[]
  query: TaskQuery
  selectedTaskId: string | null
  selectedTaskIds: Set<string>
  lastCheckedTaskId: string | null
  tableBody: HTMLElement | null
  wrapper: HTMLElement | null
  /** Display list after filter/sort/collapse, project headings included. Drives the virtual window and selection. */
  visibleRows: TableEntry[]
  /** The rows of the project above. They can be opened and edited, but not picked along with the rest. */
  parentIds: ReadonlySet<string>
  /** What a row not painted yet is taken for: a guess, then the mean of the first ones painted. */
  rowHeight: number
  /** Each row as tall as it was painted, by task or group. Titles and tags wrap, so no two need be alike. */
  heights: Map<string, number>
  /** Where each visible row starts, and the end of the last. Null once a height or a row changed. */
  offsets: number[] | null
  /** The width the heights were measured at. */
  width: number
  calibrating: boolean
  resizeObserver: ResizeObserver | null
  /** Bounds of the rendered window into visibleRows. -1 forces a repaint. */
  windowStart: number
  windowEnd: number
  renderWindow: (() => void) | null
}

export interface TableContext {
  container: HTMLElement
  scope: ProjectScope
  plugin: PMPlugin
  /** Resolved once per render pass. */
  statuses: StatusConfig[]
  priorities: PriorityConfig[]
  priorityIcons: PriorityIconSet
  showSubtreeConnections: boolean
  lineBorders: LineBorders
  collapsedIds: ReadonlySet<string>
  /** The field ids the table shows, in order, and the view's fields their widths come from. */
  columns: string[]
  fields: ViewFields
  /** What the headings stand for: a field, or `none`. */
  groupField: string
  groupSetup: FilterSetup
  /** How milestones show. Lines are drawn wherever the sort and the groups allow it. */
  milestones: MilestoneShow
  state: TableState
  onRefresh: () => Promise<void>
  onSelectionChange: () => void
  onBulkDelete: () => void
  onSortChange: () => void
  /** A column was resized, or dragged narrow enough to hide. */
  onFieldsChange: () => void
}

/** A column dragged narrower than this hides instead. */
/** Matches the title cell's `min-width` in table.css. */
const TITLE_MIN_WIDTH = 240

export function renderTable(ctx: TableContext): void {
  const wrapper = ctx.container.createDiv('pm-table-wrapper')
  ctx.state.wrapper = wrapper
  let scrollScheduled = false
  wrapper.addEventListener('scroll', () => {
    if (scrollScheduled) return
    scrollScheduled = true
    window.requestAnimationFrame(() => {
      scrollScheduled = false
      // Rebuilding the tbody nudges scrollTop near the edges, firing another scroll
      // event; repainting only on a real move stops that feeding back forever.
      const { start, end } = computeWindow(ctx.state)
      if (start === ctx.state.windowStart && end === ctx.state.windowEnd) return
      ctx.state.renderWindow?.()
    })
  })
  const table = wrapper.createEl('table', { cls: 'pm-table' })

  const thead = table.createEl('thead')
  const hrow = thead.createEl('tr')

  const selectAllTh = hrow.createEl('th', { cls: 'pm-table-cell-select' })
  const selectAllCb = selectAllTh.createEl('input', { type: 'checkbox', cls: 'pm-select-all-checkbox' })
  selectAllCb.addEventListener('change', () => {
    const ids = getSelectableIds(ctx.state)
    if (selectAllCb.checked) {
      for (const id of ids) ctx.state.selectedTaskIds.add(id)
    } else {
      ctx.state.selectedTaskIds.clear()
    }
    updateSelectCheckboxes(ctx.state)
    ctx.onSelectionChange()
  })

  const sortableHeaders: { key: SortKey; th: HTMLElement }[] = []
  const paintSortIndicators = () => {
    for (const { key, th } of sortableHeaders) {
      th.querySelector('.pm-sort-indicator')?.remove()
      const { sort } = ctx.state
      const rank = sort.findIndex((rule) => rule.key === key)
      if (rank < 0) continue
      const indicator = th.createSpan({
        text: sort[rank].dir === 'asc' ? ' \u2191' : ' \u2193',
        cls: 'pm-sort-indicator'
      })
      if (sort.length > 1) indicator.createEl('sup', { text: String(rank + 1) })
    }
  }

  const customFields = ctx.scope.customFields()
  for (const id of ctx.columns) {
    const label = viewFieldLabel(id, customFields)
    const th = hrow.createEl('th')
    const width = columnWidth(ctx.fields, id)
    const titleMin = id === 'title' ? ctx.fields.table?.widths?.title : undefined
    if (width !== undefined) th.setCssStyles({ width: `${width}px`, minWidth: `${width}px` })
    else if (titleMin !== undefined) th.setCssStyles({ minWidth: `${titleMin}px` })
    const key = SORT_KEYS.find((k) => k === id)
    if (key) {
      th.addClass('pm-table-th-sortable')
      th.setAttribute('role', 'button')
      th.setAttribute('aria-label', `Sort by ${label}`)
      th.createSpan({ text: label })
      sortableHeaders.push({ key, th })
      th.addEventListener('click', (e) => {
        const { sort } = ctx.state
        const at = sort.findIndex((rule) => rule.key === key)
        if (e.shiftKey) {
          if (at >= 0) sort[at] = { key, dir: sort[at].dir === 'asc' ? 'desc' : 'asc' }
          else if (sort.length < MAX_SORT_RULES) sort.push({ key, dir: 'asc' })
        } else {
          const dir = at === 0 && sort[0].dir === 'asc' ? 'desc' : 'asc'
          const rest = sort.filter((rule, i) => i > 0 && rule.key !== key)
          sort.splice(0, sort.length, { key, dir }, ...rest)
        }
        paintSortIndicators()
        refreshTableBody(ctx)
        ctx.onSortChange()
      })
    } else {
      th.setText(label)
    }
    resizable(th, id, ctx)
  }
  paintSortIndicators()

  ctx.state.tableBody = table.createEl('tbody')
  fillTableBody(ctx)

  void remeasureOnceFontsLoad(ctx)

  ctx.state.resizeObserver?.disconnect()
  ctx.state.resizeObserver = new ResizeObserver(() => {
    if (wrapper.clientWidth !== ctx.state.width) {
      remeasure(ctx)
      return
    }
    const { start, end } = computeWindow(ctx.state)
    if (start === ctx.state.windowStart && end === ctx.state.windowEnd) return
    ctx.state.renderWindow?.()
  })
  ctx.state.resizeObserver.observe(wrapper)
}

/**
 * Dragging a header's right edge sets that column's width in the view, or hides it. The
 * title's width is only a minimum, since it fills whatever the other columns leave.
 */
function resizable(th: HTMLElement, id: string, ctx: TableContext): void {
  const isTitle = id === 'title'
  attachColumnResize(th, isTitle ? TITLE_MIN_WIDTH : null, (width) => {
    const list = (ctx.fields.table ??= { visible: [...ctx.columns] })
    if (width === null) {
      const catalog = ctx.scope.fieldCatalog()
      const order = arrangedFields(ctx.fields, 'table', catalog)
      setFields(ctx.fields, 'table', catalog, order, (column) => column !== id && ctx.columns.includes(column))
    }
    if (width !== null && !(isTitle && width === TITLE_MIN_WIDTH)) list.widths = { ...list.widths, [id]: width }
    else if (list.widths) Reflect.deleteProperty(list.widths, id)
    tidyFields(ctx.fields, ctx.scope.fieldCatalog())
    ctx.onFieldsChange()
  })
}

export function refreshTableBody(ctx: TableContext): void {
  if (ctx.state.tableBody) {
    fillTableBody(ctx)
  }
}

function fillTableBody(ctx: TableContext): void {
  const tbody = ctx.state.tableBody
  if (!tbody) return

  // Set here rather than at build time: a settings change refills the body without
  // rebuilding the table around it.
  ctx.state.wrapper?.setAttr('data-borders', ctx.lineBorders)

  const { query, sort } = ctx.state
  const { showArchived } = query.filter
  const all = ctx.scope.tasks()
  const linesFit = milestoneLinesFit(sort, ctx.groupField, query.text)
  const divides = isDivider(ctx.scope, ctx.milestones)
  const isLine = (task: Task): boolean => linesFit && divides(task)
  const split = splitMilestones(all, showArchived, isLine)
  const tree = query.hideMilestones
    ? liftMilestones(split.tasks, (task) => (showArchived || !task.archived) && leavesOut(query.hideMilestones, task))
    : split.tasks
  const hasActiveFilter = isQueryActive(query)
  const filterContext = ctx.scope.filterContext(personKeyer(ctx.plugin.app))
  const matching = applyTaskFilterFlat(flattenTasks(tree, ctx.collapsedIds), query, filterContext)
  const above = parentMilestones(ctx.scope, ctx.milestones, query, filterContext, isLine)
  const linesAbove = hasActiveFilter && !matching.length ? [] : above.lines
  const lines = [
    ...linesAmong(split.lines, matching, hasActiveFilter, (id) => ctx.scope.projectOf(id)?.id),
    ...linesAbove
  ]
  const lineIds = new Set(lines.map(({ task }) => task.id))
  ctx.state.parentIds = new Set(above.listed.map(({ task }) => task.id))
  const guests = new Set([...above.listed, ...linesAbove].map(({ task }) => task.id))
  const flat = [...matching, ...above.listed, ...lines]

  const filteredIds = new Set(flat.map((f) => f.task.id))

  // Group by parentId once, O(N), promoting orphans whose parent was filtered out.
  const childrenByParent = new Map<string | null, FlatTask[]>()
  for (const f of flat) {
    let bucket: string | null
    if (f.parentId === null) {
      bucket = null
    } else if (hasActiveFilter && !filteredIds.has(f.parentId)) {
      bucket = null
    } else {
      bucket = f.parentId
    }
    let list = childrenByParent.get(bucket)
    if (!list) {
      list = []
      childrenByParent.set(bucket, list)
    }
    list.push(f)
  }
  for (const list of childrenByParent.values()) {
    list.sort(
      (a, b) =>
        compareToLine(a.task, b.task, (task) => lineIds.has(task.id), sort[0]?.dir ?? 'asc') ??
        compareTasks(a.task, b.task, ctx.state.sort, ctx.statuses, ctx.priorities, (task) =>
          ctx.scope.progressOf(task.id)
        )
    )
  }

  const sorted: TableTreeRow[] = []
  const addWithChildren = (parentId: string | null, trail: boolean[]) => {
    const items = childrenByParent.get(parentId)
    if (!items) return
    items.forEach((item, i) => {
      const isLastChild = i === items.length - 1
      sorted.push({ ...item, guides: padGuides(trail, item.depth), isLastChild, startsGroup: parentId === null })
      addWithChildren(item.task.id, childTreeGuides(trail, isLastChild))
    })
  }
  addWithChildren(null, [])

  // The project above has no heading of its own here: its milestones stand with the page's tasks, uncounted.
  const headed = headTableRows(
    sorted,
    ctx.groupField,
    ctx.groupSetup,
    projectGroups(ctx.plugin, ctx.scope),
    (id) => (guests.has(id) ? ctx.scope.primary?.id : ctx.scope.projectOf(id)?.id),
    ctx.collapsedIds
  )
  const rows = guests.size ? headed.map((row) => ('group' in row ? withoutGuests(row, guests) : row)) : headed
  // When filtering, show all matches regardless of collapsed parent. A folded project
  // stays folded: its heading still counts them.
  const open = hasActiveFilter ? rows : rows.filter((row) => 'group' in row || row.visible)
  ctx.state.visibleRows = drawLines(open, lineIds)
  // A row that searching, grouping or folding took away can't stay picked, or a key would act on it unseen.
  if (ctx.state.selectedTaskId && !getVisibleTaskIds(ctx.state).includes(ctx.state.selectedTaskId)) {
    ctx.state.selectedTaskId = null
  }
  ctx.state.offsets = null
  ctx.state.renderWindow = () => renderWindowRows(ctx)
  // The data changed, so repaint even if the window bounds happen to match.
  ctx.state.windowStart = -1
  ctx.state.windowEnd = -1
  renderWindowRows(ctx)
}

function withoutGuests(heading: TableHeading, guests: ReadonlySet<string>): TableHeading {
  const taskIds = heading.taskIds.filter((id) => !guests.has(id))
  return { ...heading, taskIds, count: heading.count - (heading.taskIds.length - taskIds.length) }
}

/**
 * Rows keep their original tree depth for indentation, but a filter can promote a task
 * whose parent was filtered out to the top of the display list. Padding to `depth` keeps
 * the connectors under the title they belong to and leaves the promoted gap blank.
 */
function padGuides(trail: boolean[], depth: number): boolean[] {
  if (trail.length >= depth) return trail.slice(0, depth)
  return [...Array.from<boolean>({ length: depth - trail.length }).fill(false), ...trail]
}

const ROW_OVERSCAN = 8
export const ROW_HEIGHT_ESTIMATE = 36

const rowKey = (row: TableEntry): string => {
  if ('line' in row) return `line:${row.line.id}`
  return 'group' in row ? row.group.id : row.task.id
}

export function offsetsOf(state: TableState): number[] {
  if (state.offsets) return state.offsets
  const offsets = [0]
  for (const row of state.visibleRows) {
    offsets.push(offsets[offsets.length - 1] + (state.heights.get(rowKey(row)) ?? state.rowHeight))
  }
  state.offsets = offsets
  return offsets
}

/** The row at `y` pixels below the header. */
function rowAt(state: TableState, y: number): number {
  const offsets = offsetsOf(state)
  let low = 0
  let high = Math.max(0, state.visibleRows.length - 1)
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (offsets[middle] <= y) low = middle
    else high = middle - 1
  }
  return low
}

/** The [start, end) slice of visibleRows to render at the current scroll position. */
function computeWindow(state: TableState): { start: number; end: number } {
  const wrapper = state.wrapper
  if (!wrapper) return { start: 0, end: state.visibleRows.length }
  const thead = wrapper.querySelector('thead')
  const headerHeight = thead?.instanceOf(HTMLElement) ? thead.offsetHeight : 0
  const scrollTop = Math.max(0, wrapper.scrollTop - headerHeight)
  const viewHeight = wrapper.clientHeight || 600

  const start = Math.max(0, rowAt(state, scrollTop) - ROW_OVERSCAN)
  const end = Math.min(state.visibleRows.length, rowAt(state, scrollTop + viewHeight) + 1 + ROW_OVERSCAN)
  return { start, end }
}

/** Renders the viewport rows only, bracketed by spacers that keep the scrollbar honest. */
function renderWindowRows(ctx: TableContext): void {
  const { state } = ctx
  const tbody = state.tableBody
  if (!tbody) return

  const rows = state.visibleRows
  const colCount = ctx.columns.length + 1
  const { start, end } = computeWindow(state)
  state.windowStart = start
  state.windowEnd = end

  tbody.empty()
  const offsets = offsetsOf(state)
  spacerRow(tbody, colCount, offsets[start])
  for (let i = start; i < end; i++) {
    const row = rows[i]
    if ('group' in row) renderHeadingRow(tbody, row, ctx)
    else if ('line' in row) renderMilestoneLine(tbody, row.line.id, ctx)
    else renderTaskRow(tbody, row, ctx)
  }
  spacerRow(tbody, colCount, offsets[rows.length] - offsets[end])

  const addRow = tbody.createEl('tr', { cls: 'pm-table-add-row' })
  const addCell = addRow.createEl('td', { attr: { colspan: String(colCount) } })
  renderAddButton(addCell, t('task.add'), (e) => {
    openAddTask(ctx.plugin, ctx.scope, { onSave: () => ctx.onRefresh() })
  })

  measureRows(ctx)
}

/** Fallback font metrics wrap the tags, so rows paint taller until the real font loads. */
async function remeasureOnceFontsLoad(ctx: TableContext): Promise<void> {
  await activeDocument.fonts.ready
  if (ctx.state.tableBody?.isConnected) remeasure(ctx)
}

function remeasure(ctx: TableContext): void {
  ctx.state.heights.clear()
  ctx.state.offsets = null
  renderWindowRows(ctx)
}

/**
 * Takes the painted rows' real heights and sizes the spacers by them. The rows above the
 * window keep the room they had when painted, so scrolling back and forth, or against the
 * end, asks for the same rows each time instead of trading one guess for another.
 */
function measureRows(ctx: TableContext): void {
  const { state } = ctx
  const { tableBody: tbody, wrapper } = state
  if (!tbody || !wrapper) return
  state.width = wrapper.clientWidth

  const painted = Array.from(tbody.querySelectorAll<HTMLElement>('tr.pm-table-row'), (row) => ({
    height: row.getBoundingClientRect().height
  }))
  if (!painted.length || painted[0].height <= 0) return
  const before = offsetsOf(state)
  const thead = wrapper.querySelector('thead')
  const top = rowAt(state, wrapper.scrollTop - (thead?.offsetHeight ?? 0))
  if (!state.heights.size) {
    state.rowHeight = painted.reduce((total, { height }) => total + height, 0) / painted.length
    state.offsets = null
  }
  for (const [i, { height }] of painted.entries()) {
    const row = state.visibleRows[state.windowStart + i]
    // Less than a rule's width is where the window starts, not another height.
    if (Math.abs((state.heights.get(rowKey(row)) ?? 0) - height) <= 1) continue
    state.heights.set(rowKey(row), height)
    state.offsets = null
  }
  if (state.offsets) return

  const after = offsetsOf(state)
  const spacers = tbody.querySelectorAll<HTMLElement>('.pm-table-spacer')
  const sizes = [after[state.windowStart], after[after.length - 1] - after[state.windowEnd]]
  spacers.forEach((spacer, i) => {
    spacer.toggleClass('pm-hidden', sizes[i] <= 0)
    spacer.querySelector('td')?.setCssStyles({ height: `${sizes[i]}px` })
  })
  // The rows being read stay where they are.
  const shift = after[top] - before[top]
  if (Math.abs(shift) >= 1) wrapper.scrollTop += shift

  const { start, end } = computeWindow(state)
  if (state.calibrating || (start >= state.windowStart && end <= state.windowEnd)) return
  state.calibrating = true
  renderWindowRows(ctx)
  state.calibrating = false
}

/** Always there, if empty, so that the same rows are ruled off wherever the window starts. */
function spacerRow(tbody: HTMLElement, colCount: number, height: number): void {
  const tr = tbody.createEl('tr', { cls: 'pm-table-spacer' })
  tr.toggleClass('pm-hidden', height <= 0)
  const td = tr.createEl('td', { attr: { colspan: String(colCount) } })
  td.setCssStyles({ height: `${height}px` })
}

export function updateSelectCheckboxes(state: TableState): void {
  if (!state.tableBody) return
  const rows = state.tableBody.querySelectorAll('tr[data-task-id]')
  for (const row of Array.from(rows)) {
    const id = (row as HTMLElement).dataset.taskId
    if (id === undefined) continue
    const cb = row.querySelector('.pm-select-checkbox')
    if (cb) (cb as HTMLInputElement).checked = state.selectedTaskIds.has(id)
  }
  updateHeadingCheckboxes(state)
  updateSelectAllCheckbox(state)
}

export function handleTableKeyDown(e: KeyboardEvent, ctx: TableContext): void {
  const active = activeDocument.activeElement
  // A checkbox takes no text, and is where the focus is after picking rows with it.
  const isInput =
    (active?.instanceOf(HTMLInputElement) && active.type !== 'checkbox') ||
    active?.instanceOf(HTMLTextAreaElement) ||
    active?.instanceOf(HTMLSelectElement) ||
    (active?.instanceOf(HTMLElement) && active.isContentEditable)

  if (e.key === 'Escape') {
    if (isInput) {
      // Leaving it saves it; the name being typed puts itself back on this key.
      if (!active.hasClass('pm-inline-edit')) active.blur()
      return
    }
    if (ctx.state.selectedTaskIds.size > 0) {
      ctx.state.selectedTaskIds.clear()
      updateSelectCheckboxes(ctx.state)
      ctx.onSelectionChange()
      return
    }
    ctx.state.selectedTaskId = null
    updateSelectedRow(ctx.state)
    return
  }

  if (isInput) return

  const rows = getVisibleTaskIds(ctx.state)
  if (!rows.length) return

  switch (e.key) {
    case 'ArrowDown':
    case 'j': {
      e.preventDefault()
      const idx = ctx.state.selectedTaskId ? rows.indexOf(ctx.state.selectedTaskId) : -1
      const next = Math.min(idx + 1, rows.length - 1)
      ctx.state.selectedTaskId = rows[next]
      updateSelectedRow(ctx.state)
      break
    }
    case 'ArrowUp':
    case 'k': {
      e.preventDefault()
      const idx = ctx.state.selectedTaskId ? rows.indexOf(ctx.state.selectedTaskId) : rows.length
      const prev = Math.max(idx - 1, 0)
      ctx.state.selectedTaskId = rows[prev]
      updateSelectedRow(ctx.state)
      break
    }
    case 'Enter':
    case 'e': {
      if (!ctx.state.selectedTaskId) return
      e.preventDefault()
      const owner = ctx.scope.projectOf(ctx.state.selectedTaskId)
      const task = owner ? findTaskById(owner, ctx.state.selectedTaskId) : null
      if (owner && task) {
        openTaskModal(ctx.plugin, owner, {
          task,
          onSave: async () => {
            await ctx.onRefresh()
          }
        })
      }
      break
    }
    case 'F2': {
      const id = ctx.state.selectedTaskId
      if (!id || !rows.includes(id) || !focusIsOnPage(active, ctx.container)) return
      e.preventDefault()
      updateSelectedRow(ctx.state)
      const row = ctx.state.tableBody?.querySelector(`tr[data-task-id="${id}"]`)
      if (row) startRename(row)
      break
    }
    case 'Delete':
    case 'Backspace': {
      // Held down, the key would ask again and again. With the focus in a panel or menu over
      // the table, it was meant for that.
      if (e.repeat || !focusIsOnPage(active, ctx.container)) return
      e.preventDefault()
      if (ctx.state.selectedTaskIds.size > 0) {
        ctx.onBulkDelete()
        break
      }
      const id = ctx.state.selectedTaskId
      if (id && rows.includes(id)) void deleteTask(id, ctx)
      break
    }
  }
}

/** Nothing focused, or something on the page the table is part of. */
function focusIsOnPage(active: Element | null, container: HTMLElement): boolean {
  if (!active || active === activeDocument.body) return true
  return (container.closest('.pm-root') ?? container).contains(active)
}

export function getVisibleTaskIds(state: TableState): string[] {
  return state.visibleRows.flatMap((row) => ('task' in row ? [row.task.id] : []))
}

/** What "select all" takes: the listed tasks and those a folded heading stands for. */
export function getSelectableIds(state: TableState): string[] {
  const idsOf = (row: TableEntry): string[] => {
    if ('line' in row) return []
    if ('task' in row) return state.parentIds.has(row.task.id) ? [] : [row.task.id]
    return row.taskIds
  }
  return [...new Set(state.visibleRows.flatMap(idsOf))]
}

async function deleteTask(id: string, ctx: TableContext): Promise<void> {
  const owner = ctx.scope.projectOf(id)
  const task = owner && findTaskById(owner, id)
  if (!owner || !task) return
  const agreed = await confirmDeleteTasks(ctx.plugin, [{ project: owner, taskIds: [id] }])
  if (!agreed) return
  const rows = getVisibleTaskIds(ctx.state)
  const at = rows.indexOf(id)
  // The next row that isn't going too.
  const going = new Set(flattenTasks([findTaskById(owner, id) ?? task]).map((flat) => flat.task.id))
  const stays = (row: string): boolean => !going.has(row)
  await ctx.plugin.store.deleteTask(owner, id, agreed[0])
  if (ctx.state.selectedTaskId === id) {
    ctx.state.selectedTaskId =
      rows.slice(at + 1).find(stays) ?? rows.slice(0, Math.max(at, 0)).filter(stays).at(-1) ?? null
  }
  await ctx.onRefresh()
}
