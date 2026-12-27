import { type Temporal, parsePlainDate } from '../dates'
import type { Task } from '../types'

export const CALENDAR_SCALES = ['week', 'month', 'months'] as const
export type CalendarScale = (typeof CALENDAR_SCALES)[number]

/** How several months stand on one page: columns by rows. */
export type CalendarGrid = `${number}x${number}`
export const DEFAULT_CALENDAR_GRID: CalendarGrid = '3x1'
/** More than this many beside or above each other leaves a month too small to read. */
export const MAX_CALENDAR_GRID = { columns: 6, rows: 4 }

/** The nearest layout there can be to the one asked for. */
export function calendarGrid(columns: number, rows: number): CalendarGrid {
  const within = (value: number, max: number): number => Math.min(Math.max(Math.round(value) || 1, 1), max)
  return `${within(columns, MAX_CALENDAR_GRID.columns)}x${within(rows, MAX_CALENDAR_GRID.rows)}`
}

/** A layout as it was kept, or the usual one where that can't be read. */
export function readCalendarGrid(raw: unknown): CalendarGrid {
  const [, columns, rows] = (typeof raw === 'string' && /^(\d+)x(\d+)$/.exec(raw)) || []
  return columns ? calendarGrid(Number(columns), Number(rows)) : DEFAULT_CALENDAR_GRID
}

export function gridSize(grid: CalendarGrid): { columns: number; rows: number; months: number } {
  const [columns, rows] = grid.split('x').map(Number)
  return { columns, rows, months: columns * rows }
}

/** What the scales of 3, 6 and 12 months were before the grid could be chosen. */
export const OLD_CALENDAR_SCALES: Record<string, CalendarGrid> = { quarter: '3x1', half: '3x2', year: '4x3' }

/** What the color of a task in the calendar stands for. `task` tells neighbours apart and means nothing else. */
export const CALENDAR_COLORS = ['task', 'project', 'status', 'priority'] as const
export type CalendarColor = (typeof CALENDAR_COLORS)[number]

/** A task as the calendar draws it: the days it covers, one when only its due date shows. */
export interface CalendarEntry {
  task: Task
  from: Temporal.PlainDate
  to: Temporal.PlainDate
}

/** The part of an entry within one week. */
export interface CalendarSegment {
  task: Task
  /** Counted among the days shown; 0 for Monday unless some are left out. */
  column: number
  days: number
  lane: number
  /** The entry goes on before or after this week. */
  before: boolean
  after: boolean
}

export const mondayOf = (date: Temporal.PlainDate): Temporal.PlainDate => date.subtract({ days: date.dayOfWeek - 1 })

/** The Mondays of the weeks shown: those the month of `date` touches, or its own week. */
export function calendarWeeks(date: Temporal.PlainDate, scale: CalendarScale): Temporal.PlainDate[] {
  if (scale === 'week') return [mondayOf(date)]
  const last = date.with({ day: date.daysInMonth })
  const weeks: Temporal.PlainDate[] = []
  for (let week = mondayOf(date.with({ day: 1 })); weeks.length < 6; week = week.add({ days: 7 })) {
    if (week.until(last, { largestUnit: 'day' }).days < 0) break
    weeks.push(week)
  }
  return weeks
}

/** Null for a task without a due date, which has no place in a calendar. */
export function calendarEntry(task: Task, spans: boolean): CalendarEntry | null {
  const to = parsePlainDate(task.due)
  if (!to) return null
  const start = spans && task.type !== 'milestone' ? parsePlainDate(task.start) : null
  const from = start && start.until(to, { largestUnit: 'day' }).days > 0 ? start : to
  return { task, from, to }
}

/** Longer entries come first, so that bars run above single days; then milestones, then by name. */
function byPlace(a: CalendarSegment, b: CalendarSegment): number {
  const stone = (segment: CalendarSegment): number => (segment.task.type === 'milestone' ? 0 : 1)
  return (
    a.column - b.column ||
    b.days - a.days ||
    stone(a) - stone(b) ||
    a.task.title.localeCompare(b.task.title, undefined, { numeric: true })
  )
}

const WHOLE_WEEK = [0, 1, 2, 3, 4, 5, 6]

/** The days of the weeks on a page that stay when some are left out. */
export interface CalendarFrame {
  weeks: Temporal.PlainDate[]
  /** The weekdays that have a column, 0 for Monday. */
  columns: number[]
}

/**
 * Leaves out the weekdays and the weeks that hold nothing but hidden days. A hidden day beside
 * ones that stay keeps an empty cell. Where nothing would remain, everything stays.
 */
export function calendarFrame(
  weeks: Temporal.PlainDate[],
  isHidden?: (day: Temporal.PlainDate) => boolean
): CalendarFrame {
  const open = (week: Temporal.PlainDate, column: number): boolean => !isHidden?.(week.add({ days: column }))
  const columns = WHOLE_WEEK.filter((column) => weeks.some((week) => open(week, column)))
  if (!columns.length) return { weeks, columns: WHOLE_WEEK }
  return { weeks: weeks.filter((week) => columns.some((column) => open(week, column))), columns }
}

/**
 * The entries of one week, each on the first lane that is free for all its days. Only the
 * weekdays in `columns` count, and an entry on none but closed days is left out.
 */
export function weekSegments(
  entries: CalendarEntry[],
  monday: Temporal.PlainDate,
  columns: number[] = WHOLE_WEEK,
  isOpen: (column: number) => boolean = () => true
): CalendarSegment[] {
  const offset = (date: Temporal.PlainDate): number => monday.until(date, { largestUnit: 'day' }).days
  const segments = entries.flatMap(({ task, from, to }): CalendarSegment[] => {
    const [first, last] = [offset(from), offset(to)]
    const covered = columns.filter((column) => column >= first && column <= last)
    if (!covered.some(isOpen)) return []
    const column = columns.indexOf(covered[0])
    return [{ task, column, days: covered.length, lane: 0, before: first < 0, after: last > 6 }]
  })
  segments.sort(byPlace)
  const lanes: number[] = []
  for (const segment of segments) {
    let lane = lanes.findIndex((free) => free <= segment.column)
    if (lane === -1) lane = lanes.length
    segment.lane = lane
    lanes[lane] = segment.column + segment.days
  }
  return segments
}

/** Days on either side within which two tasks should not look the same. */
const COLOR_REACH = 3

/**
 * A color out of `count` for every entry, by task id. Each task has one it goes for, which
 * hangs on its id alone, so it looks the same every time; it only takes another where a task
 * close to it in time has that one already.
 */
export function spreadColors(entries: CalendarEntry[], count: number): Map<string, number> {
  const day = (date: Temporal.PlainDate): number => Date.UTC(date.year, date.month - 1, date.day) / 86_400_000
  const spans = entries
    .map(({ task, from, to }) => ({ id: task.id, from: day(from), to: day(to) }))
    .sort((a, b) => a.from - b.from || (a.id < b.id ? -1 : 1))
  const colors = new Map<string, number>()
  let near: typeof spans = []
  for (const span of spans) {
    near = near.filter((other) => other.to + COLOR_REACH >= span.from)
    const used = Array.from({ length: count }, () => 0)
    for (const other of near) used[colors.get(other.id) ?? 0]++
    let hash = 0
    for (const char of span.id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
    let best = hash % count
    for (let i = 1; i < count && used[best] > 0; i++) {
      const next = (hash + i) % count
      if (used[next] < used[best]) best = next
    }
    colors.set(span.id, best)
    near.push(span)
  }
  return colors
}

/**
 * What a week shows in `lanes` rows, and how many entries each day leaves out. A day with more
 * than fit gives its last row to that count, so nothing is shown there, unless `counts` is off.
 */
export function fitWeek(
  segments: CalendarSegment[],
  lanes: number,
  counts = true
): { shown: CalendarSegment[]; hidden: number[] } {
  const daysOf = ({ column, days }: CalendarSegment): number[] => Array.from({ length: days }, (_, i) => column + i)
  const rows = Array.from({ length: 7 }, () => 0)
  for (const segment of segments) for (const day of daysOf(segment)) rows[day] = Math.max(rows[day], segment.lane + 1)
  const hidden = Array.from({ length: 7 }, () => 0)
  const shown = segments.filter((segment) => {
    const days = daysOf(segment)
    const fits = segment.lane < lanes && days.every((day) => rows[day] <= lanes)
    if (fits || segment.lane < lanes - (counts ? 1 : 0)) return true
    for (const day of days) hidden[day]++
    return false
  })
  return { shown, hidden }
}

/** What setting a task's due date by hand changes. Its start moves along only to stay in front of it. */
export function duePatch(task: Task, due: string): Partial<Task> {
  return due && task.start && task.start > due ? { start: due, due } : { due }
}
