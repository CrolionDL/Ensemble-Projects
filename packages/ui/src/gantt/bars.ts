import {
  isKeyMilestone,
  type CustomFieldDef,
  type PriorityConfig,
  type StatusConfig,
  type Task,
  type Temporal,
  displayName,
  formatDateShort,
  getPriorityConfig,
  getStatusConfig,
  parsePlainDate,
  t
} from '@dotpm/core'
import { cardCustomValues } from '../views/boardCards'
import { PARENT_MILESTONE } from '../composites/milestoneMark'
import { svgEl, svgText } from '#dom'
import { type GanttCanvas, ruleAt, todayX } from './canvas'
import {
  BAR_BORDER_RADIUS,
  BAR_PADDING,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type TimelineCfg,
  dateToX,
  headerBands,
  textWidth,
  scaled
} from './TimelineConfig'

/** One drawn task: `row` counts every row from the top, headings included. */
export interface GanttRow {
  task: Task
  row: number
  depth: number
}

/** A status color, or the accent the theme resolves for the canvas. */
export function barColor(canvas: GanttCanvas, statuses: StatusConfig[], task: Task): string {
  return (
    getStatusConfig(statuses, task.status)?.color ??
    getComputedStyle(canvas.svgEl).getPropertyValue('--interactive-accent').trim()
  )
}

export function drawRowHover(g: SVGGElement, canvas: GanttCanvas, row: number): void {
  g.appendChild(
    svgEl('rect', {
      x: 0,
      y: HEADER_HEIGHT + row * ROW_HEIGHT,
      width: canvas.cfg.totalWidth,
      height: ROW_HEIGHT,
      class: 'pm-gantt-row-hover'
    })
  )
}

export interface DrawnBar {
  barGroup: SVGGElement
  rect: SVGRectElement
  x: number
  y: number
  width: number
  height: number
}

export interface LabelSource {
  statuses: StatusConfig[]
  priorities: PriorityConfig[]
  customFields: CustomFieldDef[]
  /** What to show as a task's progress, when that isn't the number it stores. */
  progressOf?: (task: Task) => number
}

/** The label fields other than the title, as the text beside a bar. Empty when there are none or they hold nothing. */
export function barAsideText(task: Task, fields: string[], source: LabelSource): string {
  const custom = cardCustomValues(task, source.customFields, fields)
  const progress = source.progressOf?.(task) ?? task.progress
  const parts = fields.map((field) => {
    switch (field) {
      case 'assignees':
        return task.assignees.map(displayName).join(', ')
      case 'progress':
        return progress > 0 ? `${progress}%` : ''
      case 'dates':
        return [task.start, task.due].filter(Boolean).map(formatDateShort).join(' - ')
      case 'status':
        return getStatusConfig(source.statuses, task.status)?.label ?? task.status
      case 'priority':
        return getPriorityConfig(source.priorities, task.priority)?.label ?? task.priority
      default:
        return custom[field]?.text ?? ''
    }
  })
  return parts.filter(Boolean).join(', ')
}

/**
 * The bar itself: fill, progress, recurrence mark, label, the `aside` text past its end,
 * and tooltip. Nothing interactive.
 */
/** No bar is drawn narrower, in px. */
const MIN_BAR = 8

/**
 * Where a bar from `start` to before `end` is drawn: just inside the lines of its first and last
 * day. One too short to be seen is widened, but not across the next line.
 */
function barEdges(
  cfg: TimelineCfg,
  start: Temporal.PlainDate,
  end: Temporal.PlainDate
): { left: number; right: number } {
  const inset = Math.min(scaled(1.5), cfg.dayWidth * 0.15)
  const left = Math.max(0, dateToX(cfg, start)) + inset
  const right = Math.min(cfg.totalWidth, dateToX(cfg, end)) - inset
  if (right - left >= MIN_BAR) return { left, right }
  let line = end
  for (let days = 0; days < 31 && !ruleAt(cfg, line); days++) line = line.add({ days: 1 })
  const widened = Math.min(left + MIN_BAR, dateToX(cfg, line) - inset)
  const wide = Math.min(MIN_BAR, Math.max(cfg.dayWidth - inset * 2, MIN_BAR / 2))
  if (widened - left >= wide) return { left, right: widened }
  return { left: Math.max(0, widened - wide), right: Math.max(0, widened - wide) + wide }
}

export function drawTaskBar(
  g: SVGGElement,
  canvas: GanttCanvas,
  statuses: StatusConfig[],
  task: Task,
  row: number,
  color: string,
  aside = '',
  progress = task.progress,
  priorities: PriorityConfig[] = []
): DrawnBar | null {
  const startDate = parsePlainDate(task.start)
  const endDate = parsePlainDate(task.due)
  // A task due on E occupies day E, so the bar's right edge sits at the start of E+1.
  const effectiveStart = startDate ?? endDate
  if (!effectiveStart) return null
  const effectiveEnd = (endDate ?? effectiveStart).add({ days: 1 })

  const y = HEADER_HEIGHT + row * ROW_HEIGHT + BAR_PADDING
  const height = ROW_HEIGHT - BAR_PADDING * 2
  const midY = y + height / 2
  const { left: x, right } = barEdges(canvas.cfg, effectiveStart, effectiveEnd)
  const width = right - x

  const barGroup = svgEl('g', { class: 'pm-gantt-bar-group' })
  g.appendChild(barGroup)

  const rect = svgEl('rect', {
    x,
    y,
    width,
    height,
    rx: BAR_BORDER_RADIUS,
    ry: BAR_BORDER_RADIUS,
    fill: color,
    opacity: 0.4,
    class: 'pm-gantt-bar'
  })
  barGroup.appendChild(rect)

  if (progress > 0) {
    barGroup.appendChild(
      svgEl('rect', {
        x,
        y,
        width: (progress / 100) * width,
        'data-percent': progress,
        height,
        rx: BAR_BORDER_RADIUS,
        ry: BAR_BORDER_RADIUS,
        fill: color,
        opacity: 0.9,
        class: 'pm-gantt-bar-progress'
      })
    )
  }

  let asideX = x + width + scaled(6)
  if (task.recurrence) {
    barGroup.appendChild(svgText(t('chip.recurring'), { x: x + width + scaled(4), midY, class: 'pm-gantt-bar-icon' }))
    asideX += scaled(20)
  }
  if (aside) {
    barGroup.appendChild(svgText(aside, { x: asideX, midY, class: 'pm-gantt-bar-aside' }))
  }

  if (width > scaled(55)) {
    const maxChars = Math.max(4, Math.floor((width - scaled(16)) / scaled(7.5)))
    const title = task.title.length > maxChars ? task.title.slice(0, maxChars - 1) + '…' : task.title
    barGroup.appendChild(svgText(title, { x: x + scaled(8), midY, class: 'pm-gantt-bar-label' }))
  }

  const statusConfig = getStatusConfig(statuses, task.status)
  const tooltip = svgEl('title', {})
  const lines = [
    task.title,
    `${statusConfig?.label ?? task.status} · ${getPriorityConfig(priorities, task.priority)?.label ?? task.priority}`,
    `${t('gantt.tooltipStart', { date: task.start || '—' })}  ${t('gantt.tooltipDue', { date: task.due || '—' })}`,
    t('gantt.tooltipProgress', { percent: progress })
  ]
  if (task.assignees.length) {
    lines.push(t('gantt.tooltipAssignees', { names: task.assignees.map(displayName).join(', ') }))
  }
  tooltip.textContent = lines.join('\n')
  rect.appendChild(tooltip)

  return { barGroup, rect, x, y, width, height }
}

const MILESTONE_SIZE = (): number => scaled(12)

/** The mark before a name in the list: the status color, in the shape the task has among the bars. */
export function labelDotClass(task: Task): string {
  if (task.type !== 'milestone') return 'pm-gantt-label-dot'
  const key = isKeyMilestone(task) ? ' pm-gantt-label-dot--key' : ''
  return `pm-gantt-label-dot pm-gantt-label-dot--milestone${key}`
}

/** Where a task's bar or diamond begins and ends, null without dates. Arrows and link dots sit on these edges. */
export function barSpan(canvas: GanttCanvas, task: Task): { left: number; right: number } | null {
  const start = parsePlainDate(task.start)
  const due = parsePlainDate(task.due)
  if (task.type === 'milestone') {
    const date = due ?? start
    if (!date) return null
    const middle = dateToX(canvas.cfg, date) + canvas.cfg.dayWidth / 2
    return { left: middle - MILESTONE_SIZE(), right: middle + MILESTONE_SIZE() }
  }
  const from = start ?? due
  if (!from) return null
  return barEdges(canvas.cfg, from, (due ?? from).add({ days: 1 }))
}

export function drawMilestoneDiamond(
  g: SVGGElement,
  canvas: GanttCanvas,
  task: Task,
  row: number,
  color: string,
  notes: string[] = []
): SVGPolygonElement | null {
  const span = barSpan(canvas, task)
  if (!span) return null
  const cx = (span.left + span.right) / 2
  const cy = HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2
  const points = (size: number): string => `${cx},${cy - size} ${cx + size},${cy} ${cx},${cy + size} ${cx - size},${cy}`
  const size = MILESTONE_SIZE()
  const diamond = svgEl('polygon', {
    points: points(size),
    fill: color,
    class: 'pm-gantt-milestone',
    cursor: 'pointer'
  })
  g.appendChild(diamond)
  // A groove rather than a ring around it, so that both kinds are one size to see and to click.
  if (isKeyMilestone(task)) {
    g.appendChild(
      svgEl('polygon', {
        points: points(size - scaled(4)),
        class: 'pm-gantt-milestone-groove'
      })
    )
  }
  const tooltip = svgEl('title', {})
  tooltip.textContent = [
    t('gantt.milestoneTitle', { title: task.title }),
    t('gantt.tooltipDate', { date: task.due || task.start || '—' }),
    ...notes
  ].join('\n')
  diamond.appendChild(tooltip)
  return diamond
}

type Extent = [from: number, to: number]

/** What the header's top row already says: its months, or its years. */
function headerExtents(canvas: GanttCanvas): Extent[] {
  const texts = canvas.headerSvgEl.querySelectorAll('.pm-gantt-header-month-top, .pm-gantt-header-year')
  const extents = Array.from(texts, (text): Extent => {
    const from = Number(text.getAttribute('x'))
    return [from, from + textWidth(text.textContent ?? '')]
  })
  const mark = todayX(canvas.cfg)
  if (mark !== null) extents.push([mark - scaled(6), mark + scaled(6)])
  return extents
}

/**
 * The middle for a label of `width` that is clear of everything in `taken`: over `x`, or
 * the nearest free place beside it. Null when that is too far off to read as belonging to `x`.
 */
export function placeLabel(x: number, width: number, taken: readonly Extent[]): number | null {
  const gap = scaled(6)
  const half = width / 2
  const isFree = (middle: number): boolean =>
    middle >= half && taken.every(([from, to]) => middle + half + gap <= from || middle - half - gap >= to)
  const besides = taken.flatMap(([from, to]) => [from - gap - half, to + gap + half])
  const [nearest] = [x, ...besides].filter(isFree).sort((a, b) => Math.abs(a - x) - Math.abs(b - x))
  return nearest !== undefined && Math.abs(nearest - x) <= half + scaled(64) ? nearest : null
}

export interface MilestoneLabelOptions {
  /** Milestones without a row, drawn as full lines at the end of their day. */
  dividers?: Task[]
  /** Those of the project above have a color of their own. */
  isParents?: (task: Task) => boolean
  /** What a divider says when pointed at. Its label may have no room, so this always names it. */
  describe?: (task: Task) => string
  onOpen?: (task: Task) => void
}

/**
 * A line down the body and a label in the sticky header for every dated milestone: dashed through
 * the diamond of one with a row, full for a divider. A label with no room is left out: the
 * milestone's row or the line's tooltip still names it.
 */
export function drawMilestoneLabels(
  canvas: GanttCanvas,
  rows: GanttRow[],
  rowCount = rows.length,
  { dividers = [], isParents = () => false, describe = (task) => task.title, onOpen }: MilestoneLabelOptions = {}
): void {
  const day = (task: Task): string => task.due || task.start
  const byDay = (tasks: Task[]): Task[] =>
    tasks.filter((task) => day(task)).sort((a, b) => day(a).localeCompare(day(b)))
  const inRows = byDay(rows.flatMap(({ task }) => (task.type === 'milestone' ? [task] : [])))
  // The dividers have no row to name them, so they get their labels first.
  const all = [
    ...byDay(dividers).map((task) => ({ task, divider: true })),
    ...inRows.map((task) => ({ task, divider: false }))
  ]
  if (!all.length) return

  const linesG = svgEl('g', { class: 'pm-gantt-milestone-labels' })
  const dividersG = svgEl('g', { class: 'pm-gantt-milestone-dividers' })
  const totalH = HEADER_HEIGHT + rowCount * ROW_HEIGHT
  const taken = headerExtents(canvas)
  const onDay = new Map<string, number>()

  for (const { task, divider } of all) {
    const date = parsePlainDate(task.due) ?? parsePlainDate(task.start)
    if (!date) continue
    const parent = isParents(task) ? ` ${PARENT_MILESTONE}` : ''
    let x = dateToX(canvas.cfg, date) + canvas.cfg.dayWidth / (divider ? 1 : 2)
    if (divider) {
      // Several of one day stand side by side, so that each color shows.
      const before = onDay.get(day(task)) ?? 0
      onDay.set(day(task), before + 1)
      x += before * scaled(4)
    }
    const rule = (cls: string): SVGLineElement =>
      svgEl('line', { x1: x, y1: HEADER_HEIGHT, x2: x, y2: totalH, class: `${cls}${parent}` })
    const named = <E extends SVGElement>(el: E): E => {
      if (!divider) return el
      const tooltip = svgEl('title', {})
      tooltip.textContent = describe(task)
      el.appendChild(tooltip)
      if (onOpen) {
        el.classList.add('pm-gantt-milestone-open')
        el.addEventListener('click', () => onOpen(task))
      }
      return el
    }
    if (divider) {
      dividersG.append(rule('pm-gantt-milestone-divider'), named(rule('pm-gantt-milestone-divider-hit')))
    } else linesG.appendChild(rule('pm-gantt-milestone-line'))

    // Label rides the sticky header so it stays visible while rows scroll.
    const title = task.title.length > 16 ? task.title.slice(0, 14) + '…' : task.title
    const width = textWidth(title)
    const middle = placeLabel(x, width, taken)
    if (middle === null) continue
    taken.push([middle - width / 2, middle + width / 2])
    canvas.headerSvgEl.appendChild(
      named(
        svgText(title, {
          x: middle,
          midY: headerBands().top.midY,
          'text-anchor': 'middle',
          class: `pm-gantt-milestone-label${parent}`
        })
      )
    )
  }

  canvas.svgEl.appendChild(linesG)
  // Behind the bars, whose ends can be dragged where a divider runs.
  const bars = canvas.svgEl.querySelector('.pm-gantt-bars')
  if (bars) bars.before(dividersG)
  else canvas.svgEl.appendChild(dividersG)
}

/**
 * Out to the right, down or up, and in from the left. Without room for that between the two
 * edges it turns back along the line between the rows, in an S, so a task that starts the
 * day another ends still shows which way the dependency runs.
 */
export function arrowPath(fromX: number, fromY: number, toX: number, toY: number): string {
  const stub = scaled(12)
  if (fromY === toY) return `M ${fromX} ${fromY} H ${toX}`
  const between = fromY + (Math.sign(toY - fromY) * ROW_HEIGHT) / 2
  const middle = (fromX + toX) / 2
  const corners =
    toX - fromX >= stub * 2
      ? [
          [middle, fromY],
          [middle, toY]
        ]
      : [
          [fromX + stub, fromY],
          [fromX + stub, between],
          [toX - stub, between],
          [toX - stub, toY]
        ]
  const points = [[fromX, fromY], ...corners, [toX, toY]]
  let d = `M ${fromX} ${fromY}`
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]
    const [prevX, prevY] = points[i - 1]
    const [nextX, nextY] = points[i + 1]
    const before = Math.hypot(x - prevX, y - prevY)
    const after = Math.hypot(nextX - x, nextY - y)
    const radius = Math.min(scaled(6), before / 2, after / 2)
    // Every leg runs along one axis, so a step towards a neighbour is a step along that axis.
    const enterX = x - Math.sign(x - prevX) * radius
    const enterY = y - Math.sign(y - prevY) * radius
    const leaveX = x + Math.sign(nextX - x) * radius
    const leaveY = y + Math.sign(nextY - y) * radius
    d += ` L ${enterX} ${enterY} Q ${x} ${y} ${leaveX} ${leaveY}`
  }
  return `${d} L ${toX} ${toY}`
}

export interface DependencyArrow {
  path: SVGPathElement
  from: Task
  to: Task
}

/** An arrow from the end of each task to the start of what waits on it, where both are drawn. */
export function drawDependencyArrows(canvas: GanttCanvas, rows: GanttRow[]): DependencyArrow[] {
  const placed = new Map(rows.map(({ task, row }) => [task.id, { task, row, span: barSpan(canvas, task) }]))
  const middleOf = (row: number): number => HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2
  const arrowGroup = svgEl('g', { class: 'pm-gantt-arrows' })
  const arrows: DependencyArrow[] = []

  for (const to of placed.values()) {
    if (!to.span) continue
    for (const id of to.task.dependencies) {
      const from = placed.get(id)
      if (!from?.span) continue
      const path = svgEl('path', {
        d: arrowPath(from.span.right, middleOf(from.row), to.span.left, middleOf(to.row)),
        class: 'pm-gantt-arrow',
        'marker-end': 'url(#pm-arrowhead)'
      })
      arrowGroup.appendChild(path)
      arrows.push({ path, from: from.task, to: to.task })
    }
  }

  const defs =
    canvas.svgEl.querySelector('defs') ?? canvas.svgEl.insertBefore(svgEl('defs', {}), canvas.svgEl.firstChild)
  const marker = svgEl('marker', {
    id: 'pm-arrowhead',
    markerWidth: 8,
    markerHeight: 8,
    refX: 6,
    refY: 3,
    orient: 'auto'
  })
  marker.appendChild(svgEl('path', { d: 'M0,0 L0,6 L8,3 z', class: 'pm-gantt-arrowhead' }))
  defs.appendChild(marker)

  canvas.svgEl.appendChild(arrowGroup)
  return arrows
}
