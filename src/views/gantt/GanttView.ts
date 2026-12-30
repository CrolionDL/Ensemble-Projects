import type { Scope } from 'obsidian'
import { MILESTONE_ROWS, type MilestoneShow, isDivider, parentMilestones } from '../milestones'
import type PMPlugin from '#main'
import {
  type NonWorkingDays,
  type ViewFields,
  type GroupState,
  type SortRule,
  type Task,
  shownFields,
  type GanttGranularity,
  type TaskQuery,
  applyTaskFilterPromote,
  Temporal,
  today,
  t,
  workCalendar,
  isQueryActive,
  type Project
} from '@dotpm/core'
import { personKeyer, type ProjectScope } from '#store'
import {
  renderAddButton,
  svgEl,
  type TimelineCfg,
  buildTimelineConfig,
  clampZoom,
  dateToX,
  nonWorkingDay,
  xToDate,
  HEADER_HEIGHT,
  type FilterSetup,
  type GanttGroup,
  compareTasks,
  headGanttGroups,
  NO_GROUPS,
  sortTaskTree,
  tableGroupField,
  type GanttRows,
  drawGroupBar,
  inOrder,
  layoutRows,
  ROW_HEIGHT,
  LABEL_WIDTH,
  scaled,
  splitMilestones
} from '@dotpm/ui'
import { openAddTask } from '../addTask'
import type { SubView } from '../SubView'
import { collapsedTaskIds } from '../collapse'
import { projectGroups } from '../projectGroups'
import { adoptSvgTitles } from '#ui/tooltips'
import { attachJumpArrows } from './jumpArrows'
import { makeDragState } from './GanttDragHandler'
import type { DragState } from './GanttDragHandler'
import { makeLinkState, cancelLink } from './GanttLinkHandler'
import type { LinkState } from './GanttLinkHandler'
import {
  renderTimelineHeader,
  renderGridLines,
  renderTodayLine,
  renderTaskBar,
  renderDependencyArrows,
  renderMilestoneLabels
} from './GanttRenderer'
import type { RendererContext } from './GanttRenderer'
import { renderProjectLabel, renderTaskLabel } from './TaskLabelRenderer'

/** A pause this long, in ms, ends one scrolling gesture. */
const GESTURE_GAP = 150

/**
 * Which way a wheel gesture goes. A finger moving down a trackpad always strays a little
 * sideways; the browser ignores that where it scrolls by itself, so this has to as well.
 */
export function wheelAxis(): (e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'timeStamp'>) => 'x' | 'y' {
  let axis: 'x' | 'y' = 'y'
  let last = -Infinity
  return ({ deltaX, deltaY, timeStamp }) => {
    const [x, y] = [Math.abs(deltaX), Math.abs(deltaY)]
    const turned = axis === 'y' ? x > 10 && x > 3 * y : y > 10 && y > 3 * x
    if (timeStamp - last > GESTURE_GAP || turned) axis = x > y ? 'x' : 'y'
    last = timeStamp
    return axis
  }
}

export class GanttView implements SubView {
  private scrollEl!: HTMLElement
  private svgEl!: SVGSVGElement
  private headerSvgEl!: SVGSVGElement
  private rows: GanttRows = { tasks: [], groups: [], count: 0 }
  /** Read from settings once per render pass. */
  private collapsedIds: ReadonlySet<string> = new Set()
  private cfg!: TimelineCfg
  private drag: DragState = makeDragState()
  private link: LinkState = makeLinkState()
  /** As dragged. Until then it leaves the bars most of a narrow page. */
  private draggedWidth: number | null = null
  /** Milestones that divide the timeline instead of having a row. */
  private dividers: Task[] = []
  /** The rows of the project above. */
  private guests: ReadonlySet<string> = new Set()

  private get labelWidth(): number {
    if (this.draggedWidth !== null) return this.draggedWidth
    const width = this.container.clientWidth
    return width ? Math.min(LABEL_WIDTH, Math.max(scaled(150), Math.round(width * 0.4))) : LABEL_WIDTH
  }

  getLabelWidth(): number | null {
    return this.draggedWidth
  }
  setLabelWidth(w: number): void {
    this.draggedWidth = w
  }
  private cleanupFns: (() => void)[] = []
  /** `anchorDate` lands `offset` px from the left edge; without one, at the edge. */
  private pendingScroll: { top: number; anchorDate: Temporal.PlainDate; offset?: number } | null = null
  private zoomFrame: number | null = null

  constructor(
    private container: HTMLElement,
    private scope: ProjectScope,
    private plugin: PMPlugin,
    private onRefresh: () => Promise<void>,
    private query: TaskQuery,
    private granularity: GanttGranularity,
    private keyScope: Scope,
    private fields: ViewFields,
    private zoom: number,
    private nonWorkingDays: NonWorkingDays,
    /** Ctrl+scroll changed the zoom. */
    private onZoom: (zoom: number) => void,
    /** Empty keeps the stored order, the one rows can be dragged into. */
    private sort: SortRule[],
    private group: GroupState,
    private milestones: MilestoneShow = MILESTONE_ROWS
  ) {}

  /** Redraws at `zoom`, keeping the date at `clientX` (or the middle of the chart) where it was. */
  setZoom(zoom: number, clientX?: number): void {
    if (!this.scrollEl) return
    const rect = this.scrollEl.getBoundingClientRect()
    const offset = clientX === undefined ? this.scrollEl.clientWidth / 2 : clientX - rect.left
    this.pendingScroll = {
      top: this.scrollEl.scrollTop,
      anchorDate: xToDate(this.cfg, this.scrollEl.scrollLeft + offset),
      offset
    }
    this.zoom = zoom
    this.render()
  }

  /** Ctrl+scroll (pinch on a trackpad) zooms around the pointer, one redraw per frame. */
  private handleZoomWheel(e: WheelEvent): void {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const next = clampZoom(this.zoom * Math.exp(-e.deltaY / 300))
    if (next === this.zoom) return
    this.zoom = next
    const clientX = e.clientX
    if (this.zoomFrame !== null) return
    this.zoomFrame = window.requestAnimationFrame(() => {
      this.zoomFrame = null
      this.setZoom(this.zoom, clientX)
      this.onZoom(this.zoom)
    })
  }

  destroy(): void {
    if (this.zoomFrame !== null) window.cancelAnimationFrame(this.zoomFrame)
    for (const fn of this.cleanupFns) fn()
    this.cleanupFns = []
  }

  getScrollPosition(): { top: number; anchorDate: Temporal.PlainDate; offset: number } {
    const top = this.scrollEl?.scrollTop ?? 0
    const anchorDate = this.scrollEl ? xToDate(this.cfg, this.scrollEl.scrollLeft) : today()
    // How far the edge is into that day, so that a redraw doesn't nudge the axis.
    const offset = this.scrollEl ? dateToX(this.cfg, anchorDate) - this.scrollEl.scrollLeft : 0
    return { top, anchorDate, offset }
  }

  setPendingScroll(pos: { top: number; anchorDate: Temporal.PlainDate; offset?: number }): void {
    this.pendingScroll = pos
  }

  refresh(): void {
    this.pendingScroll = this.getScrollPosition()
    this.render()
  }

  render(): void {
    this.cleanupFns.forEach((fn) => fn())
    this.cleanupFns = []
    cancelLink(this.link)
    this.container.empty()
    this.container.addClass('pm-gantt-view')

    const groups = this.visibleGroups()
    this.collapsedIds = collapsedTaskIds(this.plugin.settings, this.scope.projects)
    this.rows = layoutRows(groups, this.collapsedIds, this.groupField() !== NO_GROUPS, this.guests)
    const shown = [...groups.flatMap((group) => group.tasks), ...this.dividers]
    this.cfg = buildTimelineConfig(shown, this.granularity, {
      zoom: this.zoom,
      isHidden: nonWorkingDay(this.nonWorkingDays, workCalendar(this.plugin.settings).exceptions()),
      minWidth: this.container.clientWidth - this.labelWidth
    })

    this.renderGantt()
  }

  private renderGantt(): void {
    const wrapper = this.container.createDiv('pm-gantt-wrapper')

    const leftPanel = wrapper.createDiv('pm-gantt-left')
    leftPanel.style.width = `${this.labelWidth}px`
    leftPanel.style.minWidth = `${this.labelWidth}px`
    const leftHeader = leftPanel.createDiv('pm-gantt-left-header')
    leftHeader.style.height = `${HEADER_HEIGHT}px`
    leftHeader.createSpan({ text: t('columns.task'), cls: 'pm-gantt-left-header-label' })
    const leftBody = leftPanel.createDiv('pm-gantt-left-body')

    const resizeHandle = wrapper.createDiv('pm-gantt-resize-handle')
    let resizing = false
    let startX = 0
    let startWidth = 0
    resizeHandle.addEventListener('mousedown', (e: MouseEvent) => {
      e.preventDefault()
      resizing = true
      startX = e.clientX
      startWidth = this.labelWidth
      activeDocument.body.addClass('pm-resize-active')
    })
    const onMouseMove = (e: MouseEvent) => {
      if (!resizing) return
      const newWidth = Math.max(scaled(150), Math.min(scaled(600), startWidth + (e.clientX - startX)))
      this.draggedWidth = newWidth
      leftPanel.style.width = `${newWidth}px`
      leftPanel.style.minWidth = `${newWidth}px`
    }
    const onMouseUp = () => {
      if (!resizing) return
      resizing = false
      activeDocument.body.removeClass('pm-resize-active')
    }
    activeDocument.addEventListener('mousemove', onMouseMove)
    activeDocument.addEventListener('mouseup', onMouseUp)
    this.cleanupFns.push(() => {
      activeDocument.removeEventListener('mousemove', onMouseMove)
      activeDocument.removeEventListener('mouseup', onMouseUp)
    })

    const rightPanel = wrapper.createDiv('pm-gantt-right')
    this.scrollEl = rightPanel
    rightPanel.addEventListener('wheel', (e) => this.handleZoomWheel(e), { passive: false })

    // The header has its own SVG in a sticky wrapper: it shares the body's horizontal
    // scroll but pins to the top, so the time period stays visible as rows scroll.
    const headerSticky = rightPanel.createDiv('pm-gantt-header-sticky')
    headerSticky.style.width = `${this.cfg.totalWidth}px`
    headerSticky.style.height = `${HEADER_HEIGHT}px`
    this.headerSvgEl = svgEl('svg', {
      width: this.cfg.totalWidth,
      height: HEADER_HEIGHT,
      class: 'pm-gantt-header-svg'
    })
    headerSticky.appendChild(this.headerSvgEl)

    const svgContainer = rightPanel.createDiv('pm-gantt-svg-container')
    svgContainer.style.width = `${this.cfg.totalWidth}px`
    // Tuck the body's top band (still drawn at y=HEADER_HEIGHT) under the sticky header.
    svgContainer.style.marginTop = `-${HEADER_HEIGHT}px`

    const totalRows = this.rows.count
    const svgHeight = HEADER_HEIGHT + (totalRows + 1) * ROW_HEIGHT // +1 for add-task row

    this.svgEl = svgEl('svg', {
      width: this.cfg.totalWidth,
      height: svgHeight,
      class: 'pm-gantt-svg'
    })
    svgContainer.appendChild(this.svgEl)

    const undo = () => {
      if (this.drag.isDragging) return
      void this.plugin.undoLastAction()
      return false
    }
    const redo = () => {
      if (this.drag.isDragging) return
      void this.plugin.redoLastAction()
      return false
    }
    const keyHandlers = [
      this.keyScope.register([], 'Escape', () => {
        cancelLink(this.link)
      }),
      this.keyScope.register(['Mod'], 'z', undo),
      this.keyScope.register(['Mod', 'Shift'], 'z', redo),
      this.keyScope.register(['Mod'], 'y', redo)
    ]
    this.cleanupFns.push(() => {
      for (const handler of keyHandlers) this.keyScope.unregister(handler)
    })

    const ctx = this.makeRendererContext()
    renderTimelineHeader(ctx)
    renderGridLines(ctx, totalRows)
    renderTodayLine(ctx, svgHeight)
    this.renderTaskRows(leftBody, ctx)
    renderDependencyArrows(ctx)
    renderMilestoneLabels(ctx)
    adoptSvgTitles(this.svgEl)
    adoptSvgTitles(this.headerSvgEl)
    this.cleanupFns.push(attachJumpArrows(rightPanel, leftBody, ctx, this.rows.tasks))

    // The left panel is overflow:hidden, so its wheel events would be swallowed.
    const along = wheelAxis()
    const onLeftWheel = (e: WheelEvent) => {
      if (along(e) === 'y') rightPanel.scrollTop += e.deltaY
      else rightPanel.scrollLeft += e.deltaX
      e.preventDefault()
    }
    leftPanel.addEventListener('wheel', onLeftWheel, { passive: false })
    this.cleanupFns.push(() => leftPanel.removeEventListener('wheel', onLeftWheel))

    const addRow = leftBody.createDiv('pm-gantt-label-row pm-gantt-add-row')
    addRow.style.height = `${ROW_HEIGHT}px`
    renderAddButton(addRow, t('task.add'), (e) => {
      openAddTask(this.plugin, this.scope, { onSave: () => this.onRefresh() })
    })

    // The right panel's horizontal scrollbar eats into its viewport height, letting it
    // scroll further than the left body; without this spacer the rows desync at the bottom.
    const leftSpacer = leftBody.createDiv()
    leftSpacer.addClass('pm-no-shrink')
    const syncSpacer = () => {
      const hScrollbarH = rightPanel.offsetHeight - rightPanel.clientHeight
      leftSpacer.style.height = `${hScrollbarH}px`
    }

    rightPanel.addEventListener('scroll', () => {
      syncSpacer()
      leftBody.scrollTop = rightPanel.scrollTop
    })

    const place = (): void => {
      syncSpacer()
      if (this.pendingScroll) {
        const { top, anchorDate, offset = 0 } = this.pendingScroll
        rightPanel.scrollTop = top
        rightPanel.scrollLeft = Math.max(0, dateToX(this.cfg, anchorDate) - offset)
        this.pendingScroll = null
      } else {
        this.scrollToToday()
      }
      // The scroll event comes a frame late, which would show the names at the top for that long.
      leftBody.scrollTop = rightPanel.scrollTop
    }
    // Right away when there is a size to scroll in, so that a redraw never paints the wrong place.
    if (rightPanel.clientWidth) place()
    else window.requestAnimationFrame(place)
  }

  private renderTaskRows(leftBody: HTMLElement, ctx: RendererContext): void {
    // A status can have a color close to either kind's, so the color says one thing at a time.
    const byProject = this.scope.parent !== null && this.milestones.parents !== 'hidden'
    this.svgEl.classList.toggle('pm-gantt-svg--by-project', byProject)
    const barsGroup = svgEl('g', { class: 'pm-gantt-bars' })
    this.svgEl.appendChild(barsGroup)

    const labelCtx = {
      plugin: this.plugin,
      scope: this.scope,
      statuses: this.scope.config.statuses,
      collapsedIds: this.collapsedIds,
      canReorder: !this.sort.length,
      guests: this.guests,
      byProject,
      onRefresh: this.onRefresh
    }
    inOrder(
      this.rows,
      (row) => {
        renderProjectLabel(leftBody, row, labelCtx)
        drawGroupBar(barsGroup, ctx, row)
      },
      ({ task, depth, row }) => {
        renderTaskLabel(leftBody, task, depth, labelCtx)
        renderTaskBar(barsGroup, task, row, ctx)
      }
    )
  }

  private makeRendererContext(): RendererContext {
    return {
      svgEl: this.svgEl,
      headerSvgEl: this.headerSvgEl,
      cfg: this.cfg,
      weekLabel: this.plugin.settings.ganttWeekLabel,
      gridLines: this.plugin.settings.ganttGridLines,
      isOff: (date) => workCalendar(this.plugin.settings).isOff(date),
      plugin: this.plugin,
      scope: this.scope,
      statuses: this.scope.config.statuses,
      labelFields: shownFields(this.fields, 'gantt', this.scope.fieldCatalog()).filter((id) => id !== 'title'),
      labelSource: {
        statuses: this.scope.config.statuses,
        priorities: this.scope.config.priorities,
        customFields: this.scope.customFields(),
        progressOf: (task) => this.scope.progressOf(task.id)
      },
      rows: this.rows,
      dividers: this.dividers,
      drag: this.drag,
      link: this.link,
      onRefresh: this.onRefresh,
      cleanupFns: this.cleanupFns
    }
  }

  private setup(): FilterSetup {
    return this.scope.filterSetup(this.query.filter, personKeyer(this.plugin.app))
  }

  private groupField(): string {
    return tableGroupField(this.setup(), this.group)
  }

  /** The tasks the filter leaves, sorted, under the headings the view groups by. */
  private visibleGroups(): GanttGroup[] {
    const context = this.scope.filterContext(personKeyer(this.plugin.app))
    const { statuses, priorities } = this.scope.config
    const compare = (a: Task, b: Task): number =>
      compareTasks(a, b, this.sort, statuses, priorities, (task) => this.scope.progressOf(task.id))
    const field = this.groupField()
    const sorted = (tasks: Task[]): Task[] => (this.sort.length ? sortTaskTree(tasks, compare) : tasks)
    const filtered = isQueryActive(this.query)
    const above = parentMilestones(this.scope, this.milestones, this.query, context)
    const listed = above.listed.map(({ task }) => task)
    this.guests = new Set(listed.map((task) => task.id))
    this.dividers = []
    const shownOf = (project: Project): Task[] => {
      const { tasks, lines } = splitMilestones(
        project.tasks,
        this.query.filter.showArchived,
        isDivider(this.scope, this.milestones)
      )
      const shown = applyTaskFilterPromote(tasks, this.query, context)
      if (shown.length || !filtered) this.dividers.push(...lines.map(({ task }) => task))
      return shown
    }
    const projects = projectGroups(this.plugin, this.scope).map(({ project, ...group }) => {
      const tasks = shownOf(project)
      // The project above has no heading here, so its milestones stand first among the page's own tasks.
      return { ...group, tasks: sorted(project === this.scope.primary ? [...listed, ...tasks] : tasks) }
    })
    if (!filtered || projects.some((group) => group.tasks.length)) {
      this.dividers.push(...above.lines.map(({ task }) => task))
    }
    if (field === 'project') return projects
    // Without their headings the projects' tasks are in one list, so they sort as one.
    return headGanttGroups(projects, field, this.setup()).map((group) => ({ ...group, tasks: sorted(group.tasks) }))
  }

  scrollToToday(): void {
    if (!this.scrollEl) return
    const x = dateToX(this.cfg, today())
    const center = x - this.scrollEl.clientWidth / 2
    this.scrollEl.scrollLeft = Math.max(0, center)
  }
}
