import { type GanttCanvas, isWeekend, todayX } from './canvas'
import { HEADER_HEIGHT, dateToX, dayX, getWeekNumber, headerBands, isHiddenDay, scaled } from './TimelineConfig'
import { svgEl, svgText } from '#dom'
import { Temporal, type GanttWeekLabel, formatDateRange, formatMonthShort, t, today } from '@dotpm/core'

function formatWeekLabel(weekStart: Temporal.PlainDate, days: number, weekNum: number, mode: GanttWeekLabel): string {
  if (mode === 'weekNumber') return t('gantt.weekShort', { week: weekNum })
  const range = formatDateRange(weekStart, weekStart.add({ days: days - 1 }))
  if (mode === 'dateRange') return range
  return t('gantt.weekWithRange', { week: weekNum, range })
}

export function renderTimelineHeader(ctx: GanttCanvas): void {
  const g = svgEl('g', { class: 'pm-gantt-header' })

  g.appendChild(
    svgEl('rect', {
      x: 0,
      y: 0,
      width: ctx.cfg.totalWidth,
      height: HEADER_HEIGHT,
      class: 'pm-gantt-header-bg'
    })
  )

  const { granularity } = ctx.cfg
  if (granularity === 'day') renderDayHeader(g, ctx)
  else if (granularity === 'week') renderWeekHeader(g, ctx)
  else if (granularity === 'month') renderMonthHeader(g, ctx)
  else if (granularity === 'quarter') renderQuarterHeader(g, ctx)
  else renderYearHeader(g, ctx)

  ctx.headerSvgEl.appendChild(g)
}

function renderDayHeader(g: SVGGElement, ctx: GanttCanvas): void {
  const { bottom } = headerBands()
  const { startDate, totalDays, dayWidth } = ctx.cfg
  const now = today()
  renderMonthBands(g, ctx)
  for (let i = 0; i < totalDays; i++) {
    if (isHiddenDay(ctx.cfg, i)) continue
    const d = startDate.add({ days: i })
    const x = dayX(ctx.cfg, i)
    if ((ctx.isOff ?? isWeekend)(d)) {
      g.appendChild(
        svgEl('rect', {
          x,
          y: bottom.y,
          width: dayWidth,
          height: bottom.height,
          class: 'pm-gantt-weekend-header'
        })
      )
    }
    if (dayWidth >= scaled(20)) {
      g.appendChild(
        svgText(String(d.day), {
          x: x + dayWidth / 2,
          midY: bottom.midY,
          class: d.equals(now) ? 'pm-gantt-header-day pm-gantt-header-day--today' : 'pm-gantt-header-day'
        })
      )
    }
  }
}

function renderWeekHeader(g: SVGGElement, ctx: GanttCanvas): void {
  const { bottom } = headerBands()
  const { startDate, totalDays } = ctx.cfg
  renderMonthBands(g, ctx)

  // Aligned to real Mondays so the header ticks match the grid lines.
  const offsetToMonday = startDate.dayOfWeek === 1 ? 0 : 8 - startDate.dayOfWeek

  const labelMode = ctx.weekLabel

  if (offsetToMonday > 0) {
    const weekNum = getWeekNumber(startDate)
    const w = dayX(ctx.cfg, offsetToMonday)
    g.appendChild(
      svgText(formatWeekLabel(startDate, offsetToMonday, weekNum, labelMode), {
        x: w / 2,
        midY: bottom.midY,
        class: 'pm-gantt-header-week'
      })
    )
  }

  let i = offsetToMonday
  while (i < totalDays) {
    const d = startDate.add({ days: i })
    const weekNum = getWeekNumber(d)
    const x = dayX(ctx.cfg, i)
    const daysInWeek = Math.min(7, totalDays - i)
    const w = dayX(ctx.cfg, i + daysInWeek) - x
    g.appendChild(
      svgText(formatWeekLabel(d, daysInWeek, weekNum, labelMode), {
        x: x + w / 2,
        midY: bottom.midY,
        class: 'pm-gantt-header-week'
      })
    )
    g.appendChild(
      svgEl('line', {
        x1: x,
        y1: bottom.y,
        x2: x,
        y2: HEADER_HEIGHT,
        class: 'pm-gantt-header-tick'
      })
    )
    i += 7
  }
}

function renderMonthHeader(g: SVGGElement, ctx: GanttCanvas): void {
  const { bottom } = headerBands()
  renderYearBands(g, ctx)
  let monthStart = ctx.cfg.startDate.with({ day: 1 })
  while (Temporal.PlainDate.compare(monthStart, ctx.cfg.endDate) < 0) {
    const nextMonthStart = monthStart.add({ months: 1 })
    const x1 = Math.max(0, dateToX(ctx.cfg, monthStart))
    const x2 = Math.min(ctx.cfg.totalWidth, dateToX(ctx.cfg, nextMonthStart))
    const w = x2 - x1
    g.appendChild(
      svgText(formatMonthShort(monthStart), {
        x: x1 + w / 2,
        midY: bottom.midY,
        class: 'pm-gantt-header-month'
      })
    )
    g.appendChild(
      svgEl('line', {
        x1,
        y1: bottom.y,
        x2: x1,
        y2: HEADER_HEIGHT,
        class: 'pm-gantt-header-tick'
      })
    )
    monthStart = nextMonthStart
  }
}

function renderQuarterHeader(g: SVGGElement, ctx: GanttCanvas): void {
  const { bottom } = headerBands()
  renderYearBands(g, ctx)
  const { startDate } = ctx.cfg
  let date = Temporal.PlainDate.from({
    year: startDate.year,
    month: Math.floor((startDate.month - 1) / 3) * 3 + 1,
    day: 1
  })
  while (Temporal.PlainDate.compare(date, ctx.cfg.endDate) < 0) {
    const q = Math.floor((date.month - 1) / 3) + 1
    const nextQStart = date.add({ months: 3 })
    const x1 = Math.max(0, dateToX(ctx.cfg, date))
    const x2 = Math.min(ctx.cfg.totalWidth, dateToX(ctx.cfg, nextQStart))
    g.appendChild(
      svgText(t('gantt.quarterYear', { quarter: q, year: String(date.year) }), {
        x: x1 + (x2 - x1) / 2,
        midY: bottom.midY,
        class: 'pm-gantt-header-quarter'
      })
    )
    date = nextQStart
  }
}

function renderYearHeader(g: SVGGElement, ctx: GanttCanvas): void {
  const { bottom } = headerBands()
  renderYearBands(g, ctx)
  const { startDate } = ctx.cfg
  let date = Temporal.PlainDate.from({
    year: startDate.year,
    month: Math.floor((startDate.month - 1) / 3) * 3 + 1,
    day: 1
  })
  while (Temporal.PlainDate.compare(date, ctx.cfg.endDate) < 0) {
    const q = Math.floor((date.month - 1) / 3) + 1
    const nextQStart = date.add({ months: 3 })
    const x1 = Math.max(0, dateToX(ctx.cfg, date))
    const x2 = Math.min(ctx.cfg.totalWidth, dateToX(ctx.cfg, nextQStart))
    g.appendChild(
      svgText(t('gantt.quarterShort', { quarter: q }), {
        x: x1 + (x2 - x1) / 2,
        midY: bottom.midY,
        class: 'pm-gantt-header-quarter'
      })
    )
    g.appendChild(
      svgEl('line', {
        x1,
        y1: bottom.y,
        x2: x1,
        y2: HEADER_HEIGHT,
        class: 'pm-gantt-header-tick'
      })
    )
    date = nextQStart
  }
}

/** Where a band's label starts: at its left edge, or past today's diamond if that is there. */
function bandLabelX(ctx: GanttCanvas, x1: number): number {
  const mark = todayX(ctx.cfg)
  const start = x1 + scaled(6)
  return mark !== null && mark > x1 - scaled(6) && mark < x1 + scaled(56) ? Math.max(start, mark + scaled(12)) : start
}

function renderMonthBands(g: SVGGElement, ctx: GanttCanvas): void {
  const { top } = headerBands()
  let monthStart = ctx.cfg.startDate.with({ day: 1 })
  while (Temporal.PlainDate.compare(monthStart, ctx.cfg.endDate) < 0) {
    const nextMonthStart = monthStart.add({ months: 1 })
    const x1 = Math.max(0, dateToX(ctx.cfg, monthStart))
    const x2 = Math.min(ctx.cfg.totalWidth, dateToX(ctx.cfg, nextMonthStart))
    const w = x2 - x1
    g.appendChild(
      svgEl('rect', {
        x: x1,
        y: top.y,
        width: w,
        height: top.height,
        class: (monthStart.month - 1) % 2 === 0 ? 'pm-gantt-band-even' : 'pm-gantt-band-odd'
      })
    )
    g.appendChild(
      svgText(formatMonthShort(monthStart, true), {
        x: bandLabelX(ctx, x1),
        midY: top.midY,
        class: 'pm-gantt-header-month-top'
      })
    )
    monthStart = nextMonthStart
  }
}

function renderYearBands(g: SVGGElement, ctx: GanttCanvas): void {
  const { top } = headerBands()
  let date = Temporal.PlainDate.from({ year: ctx.cfg.startDate.year, month: 1, day: 1 })
  while (Temporal.PlainDate.compare(date, ctx.cfg.endDate) < 0) {
    const yearEnd = date.add({ years: 1 })
    const x1 = Math.max(0, dateToX(ctx.cfg, date))
    const x2 = Math.min(ctx.cfg.totalWidth, dateToX(ctx.cfg, yearEnd))
    g.appendChild(
      svgEl('rect', {
        x: x1,
        y: top.y,
        width: x2 - x1,
        height: top.height,
        class: date.year % 2 === 0 ? 'pm-gantt-band-even' : 'pm-gantt-band-odd'
      })
    )
    g.appendChild(
      svgText(String(date.year), {
        x: bandLabelX(ctx, x1),
        midY: top.midY,
        class: 'pm-gantt-header-year'
      })
    )
    date = yearEnd
  }
}
