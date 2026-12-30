import {
  type GanttGranularity,
  type Task,
  applyTaskFilterPromote,
  isQueryActive,
  milestoneMode,
  shownFields,
  today,
  t
} from '@dotpm/core'
import { svgEl } from '#dom'
import { SegmentedControl } from '#primitives/SegmentedControl'
import { renderStatusDot } from '../StatusBadge'
import {
  barAsideText,
  barColor,
  drawDependencyArrows,
  drawMilestoneDiamond,
  drawMilestoneLabels,
  drawRowHover,
  drawTaskBar,
  labelDotClass,
  type GanttRow
} from '../gantt/bars'
import {
  type GanttGroup,
  type GanttGroupRow,
  drawGroupBar,
  inOrder,
  layoutRows,
  renderGroupLabel
} from '../gantt/groups'
import type { GanttCanvas } from '../gantt/canvas'
import { renderGridLines, renderTodayLine } from '../gantt/canvas'
import { renderTimelineHeader } from '../gantt/header'
import {
  HEADER_HEIGHT,
  LABEL_WIDTH,
  ROW_HEIGHT,
  scaled,
  buildTimelineConfig,
  dateToX,
  nonWorkingDay,
  dayOff
} from '../gantt/TimelineConfig'
import { headGanttGroups, NO_GROUPS, tableGroupField } from './tableGroups'
import { splitMilestones } from './milestoneLines'
import { compareTasks, sortTaskTree } from './tableSort'
import {
  customFieldColumns,
  fieldCatalogOf,
  filterContextOf,
  filterSetupOf,
  mergedConfig,
  queryOf,
  type ViewModel
} from './model'

const granularities = (): { id: GanttGranularity; label: string }[] => [
  { id: 'day', label: t('granularity.day') },
  { id: 'week', label: t('granularity.week') },
  { id: 'month', label: t('granularity.month') },
  { id: 'quarter', label: t('granularity.quarter') },
  { id: 'year', label: t('granularity.year') }
]

/** The groups, and the milestones that divide the timeline instead of having a row. */
function visibleGroups(model: ViewModel, field: string): { groups: GanttGroup[]; dividers: Task[] } {
  const query = queryOf(model, 'gantt')
  const context = filterContextOf(model)
  const sort = model.ganttSort ?? []
  const { statuses, priorities } = mergedConfig(model)
  const sorted = (tasks: Task[]): Task[] =>
    sort.length ? sortTaskTree(tasks, (a, b) => compareTasks(a, b, sort, statuses, priorities)) : tasks
  const asLines = milestoneMode('gantt', model.milestones) === 'lines'
  const dividers: Task[] = []
  const shownOf = (tasks: Task[]): Task[] => {
    const split = splitMilestones(tasks, query.filter.showArchived, () => asLines)
    const shown = applyTaskFilterPromote(split.tasks, query, context)
    if (shown.length || !isQueryActive(query)) dividers.push(...split.lines.map(({ task }) => task))
    return sorted(shown)
  }
  const projects = model.projects.map((project) => ({
    id: project.id,
    title: project.title,
    color: project.color,
    parentId: project.parentId ?? null,
    progress: project.progress ?? null,
    tasks: shownOf(project.tasks)
  }))
  if (field === 'project') return { groups: projects, dividers }
  const groups = headGanttGroups(projects, field, filterSetupOf(model)).map((group) => ({
    ...group,
    tasks: sorted(group.tasks)
  }))
  return { groups, dividers }
}

function renderLabel(container: HTMLElement, model: ViewModel, task: Task, depth: number): void {
  const el = container.createDiv('pm-gantt-label-row')
  el.setCssStyles({ height: `${ROW_HEIGHT}px`, paddingLeft: `${scaled(depth * 18 + 8)}px` })
  el.dataset.taskId = task.id
  el.createSpan({ cls: 'pm-gantt-label-spacer' })
  renderStatusDot(el, task.status, mergedConfig(model).statuses, labelDotClass(task))
  el.createSpan({ text: task.title, cls: 'pm-gantt-label-title' })
  el.createSpan({ text: task.progress > 0 ? `${task.progress}%` : '', cls: 'pm-gantt-label-progress' })
}

function renderBody(container: HTMLElement, model: ViewModel, granularity: GanttGranularity): void {
  const field = tableGroupField(filterSetupOf(model), model.group)
  const { groups, dividers } = visibleGroups(model, field)
  const tasks = [...groups.flatMap((group) => group.tasks), ...dividers]
  const rows = layoutRows(groups, new Set(), field !== NO_GROUPS)
  const cfg = buildTimelineConfig(tasks, granularity, {
    isHidden: nonWorkingDay(model.nonWorkingDays, model.settings)
  })
  const config = mergedConfig(model)
  const statuses = config.statuses
  const labelFields = shownFields(model.fields, 'gantt', fieldCatalogOf(model)).filter((id) => id !== 'title')
  const labelSource = { statuses, priorities: config.priorities, customFields: customFieldColumns(model) }

  const wrapper = container.createDiv('pm-gantt-wrapper')
  const leftPanel = wrapper.createDiv('pm-gantt-left')
  leftPanel.setCssStyles({ width: `${LABEL_WIDTH}px`, minWidth: `${LABEL_WIDTH}px` })
  const leftHeader = leftPanel.createDiv('pm-gantt-left-header')
  leftHeader.setCssStyles({ height: `${HEADER_HEIGHT}px` })
  leftHeader.createSpan({ text: t('columns.task'), cls: 'pm-gantt-left-header-label' })
  const leftBody = leftPanel.createDiv('pm-gantt-left-body')
  const rightPanel = wrapper.createDiv('pm-gantt-right')
  const headerSticky = rightPanel.createDiv('pm-gantt-header-sticky')
  headerSticky.setCssStyles({ width: `${cfg.totalWidth}px`, height: `${HEADER_HEIGHT}px` })
  const headerSvgEl = svgEl('svg', { width: cfg.totalWidth, height: HEADER_HEIGHT, class: 'pm-gantt-header-svg' })
  headerSticky.appendChild(headerSvgEl)

  const svgContainer = rightPanel.createDiv('pm-gantt-svg-container')
  svgContainer.setCssStyles({ width: `${cfg.totalWidth}px`, marginTop: `-${HEADER_HEIGHT}px` })
  const svgHeight = HEADER_HEIGHT + (rows.count + 1) * ROW_HEIGHT
  const canvasSvg = svgEl('svg', { width: cfg.totalWidth, height: svgHeight, class: 'pm-gantt-svg' })
  svgContainer.appendChild(canvasSvg)

  const canvas: GanttCanvas = {
    svgEl: canvasSvg,
    headerSvgEl,
    cfg,
    weekLabel: model.settings.ganttWeekLabel,
    isOff: dayOff(model.settings)
  }
  renderTimelineHeader(canvas)
  renderGridLines(canvas, rows.count)
  renderTodayLine(canvas, svgHeight)

  const barsGroup = svgEl('g', { class: 'pm-gantt-bars' })
  canvasSvg.appendChild(barsGroup)
  const drawTask = ({ task, depth, row }: GanttRow): void => {
    renderLabel(leftBody, model, task, depth)
    if (!task.start && !task.due) return
    const color = barColor(canvas, statuses, task)
    drawRowHover(barsGroup, canvas, row)
    if (task.type === 'milestone') drawMilestoneDiamond(barsGroup, canvas, task, row, color)
    else {
      drawTaskBar(
        barsGroup,
        canvas,
        statuses,
        task,
        row,
        color,
        barAsideText(task, labelFields, labelSource),
        task.progress,
        labelSource.priorities
      )
    }
  }
  const drawGroup = (row: GanttGroupRow): void => {
    renderGroupLabel(leftBody, row)
    drawGroupBar(barsGroup, canvas, row)
  }
  inOrder(rows, drawGroup, drawTask)
  drawDependencyArrows(canvas, rows.tasks)
  drawMilestoneLabels(canvas, rows.tasks, rows.count, { dividers })

  leftPanel.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      rightPanel.scrollTop += e.deltaY
      rightPanel.scrollLeft += e.deltaX
      e.preventDefault()
    },
    { passive: false }
  )
  rightPanel.addEventListener('scroll', () => {
    leftBody.scrollTop = rightPanel.scrollTop
  })
  window.requestAnimationFrame(() => {
    rightPanel.scrollLeft = Math.max(0, dateToX(cfg, today()) - rightPanel.clientWidth / 2)
  })
}

/** The timeline without drag, links or editing. The zoom control still works, on the page. */
export function renderSnapshotGantt(container: HTMLElement, model: ViewModel): HTMLElement {
  container.addClass('pm-gantt-view')
  let granularity = model.settings.ganttGranularity
  const bar = container.createDiv('pm-gantt-controls')
  const body = container.createDiv('pm-gantt-body')
  const paint = (): void => {
    body.empty()
    renderBody(body, model, granularity)
  }
  new SegmentedControl<GanttGranularity>(bar, {
    options: granularities(),
    active: granularity,
    onChange: (level) => {
      granularity = level
      paint()
    }
  })
  paint()
  return body
}
