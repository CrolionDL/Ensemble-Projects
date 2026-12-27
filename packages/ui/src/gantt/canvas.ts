import { type GanttWeekLabel, type Temporal, today } from '@dotpm/core'
import { svgEl } from '#dom'
import type { TimelineCfg } from './TimelineConfig'
import { ROW_HEIGHT, HEADER_HEIGHT, dateToX, dayX, headerBands, isHiddenDay, scaled } from './TimelineConfig'

/** The two SVG surfaces a gantt draws on and the timeline they share. */
export interface GanttCanvas {
  svgEl: SVGSVGElement
  headerSvgEl: SVGSVGElement
  cfg: TimelineCfg
  weekLabel: GanttWeekLabel
  /** False leaves out the lines running down between the dates. */
  gridLines?: boolean
  /** The days shaded as off; weekends unless told otherwise. */
  isOff?: (date: Temporal.PlainDate) => boolean
}

export const isWeekend = (date: Temporal.PlainDate): boolean => date.dayOfWeek > 5

/** Closer together than this, lines read as a tint. */
const MIN_GAP = 7

/**
 * The line a day starts with: a strong one where a unit of the header starts, a faint one for
 * the next smaller unit while there is room between them.
 */
export function ruleAt({ granularity, dayWidth }: TimelineCfg, date: Temporal.PlainDate): 'major' | 'minor' | null {
  const monday = date.dayOfWeek === 1
  const first = date.day === 1
  const quarter = first && (date.month - 1) % 3 === 0
  const fits = (days: number): boolean => dayWidth * days >= scaled(MIN_GAP)
  switch (granularity) {
    case 'day':
    case 'week':
      return monday ? 'major' : fits(1) ? 'minor' : null
    case 'month':
      return first ? 'major' : monday && fits(7) ? 'minor' : null
    default:
      return quarter ? 'major' : first && fits(30) ? 'minor' : null
  }
}

export function renderGridLines(ctx: GanttCanvas, totalRows: number): void {
  const g = svgEl('g', { class: 'pm-gantt-grid' })

  const totalHeight = HEADER_HEIGHT + totalRows * ROW_HEIGHT
  const { startDate, totalDays, dayWidth, granularity } = ctx.cfg

  const rules = { major: '', minor: '' }
  const isOff = ctx.isOff ?? isWeekend
  for (let i = 0; i < totalDays; i++) {
    const d = startDate.add({ days: i })
    const x = dayX(ctx.cfg, i)
    // A hidden day keeps its gridline, drawn where the next shown day starts.
    const isMonday = d.dayOfWeek === 1
    const isFirst = d.day === 1

    if (granularity === 'day' && !isHiddenDay(ctx.cfg, i) && isOff(d)) {
      g.appendChild(
        svgEl('rect', {
          x,
          y: HEADER_HEIGHT,
          width: dayWidth,
          height: totalHeight - HEADER_HEIGHT,
          class: 'pm-gantt-weekend'
        })
      )
    }

    const kind = isHiddenDay(ctx.cfg, i) && !isMonday && !isFirst ? null : ruleAt(ctx.cfg, d)
    if (kind) rules[kind] += `M${x} ${HEADER_HEIGHT}V${totalHeight}`
  }
  if (ctx.gridLines ?? true) {
    g.appendChild(svgEl('path', { d: rules.minor, class: 'pm-gantt-gridline-v pm-gantt-gridline-v--minor' }))
    g.appendChild(svgEl('path', { d: rules.major, class: 'pm-gantt-gridline-v' }))
  }

  for (let r = 0; r <= totalRows; r++) {
    const y = HEADER_HEIGHT + r * ROW_HEIGHT
    g.appendChild(
      svgEl('line', {
        x1: 0,
        y1: y,
        x2: ctx.cfg.totalWidth,
        y2: y,
        class: 'pm-gantt-gridline-h'
      })
    )
  }

  ctx.svgEl.appendChild(g)
}

/** The middle of today's column, or null when the timeline does not reach it. */
export function todayX(cfg: TimelineCfg): number | null {
  const now = today()
  const x = (dateToX(cfg, now) + dateToX(cfg, now.add({ days: 1 }))) / 2
  return x < 0 || x > cfg.totalWidth ? null : x
}

export function renderTodayLine(ctx: GanttCanvas, svgHeight: number): void {
  const x = todayX(ctx.cfg)
  if (x === null) return

  ctx.svgEl.appendChild(svgEl('line', { x1: x, y1: HEADER_HEIGHT, x2: x, y2: svgHeight, class: 'pm-gantt-today-line' }))

  // In the header's upper row, clear of the dates, and riding along as rows scroll under it.
  const { midY } = headerBands().top
  const tall = scaled(8)
  const wide = scaled(6)
  ctx.headerSvgEl.appendChild(
    svgEl('polygon', {
      points: `${x},${midY - tall} ${x + wide},${midY} ${x},${midY + tall} ${x - wide},${midY}`,
      class: 'pm-gantt-today-diamond'
    })
  )
}
