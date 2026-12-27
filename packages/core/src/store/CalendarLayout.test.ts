import { describe, expect, it } from 'vitest'
import { Temporal } from '../dates'
import { makeTask } from '../types'
import {
  type CalendarEntry,
  calendarEntry,
  calendarFrame,
  calendarWeeks,
  duePatch,
  fitWeek,
  spreadColors,
  weekSegments
} from './CalendarLayout'

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso)
const monday = date('2026-12-21')
const entry = (title: string, start: string, due: string, spans = true): CalendarEntry => {
  const found = calendarEntry(makeTask({ id: title, title, start, due }), spans)
  if (!found) throw new Error('no entry')
  return found
}

describe('calendarWeeks', () => {
  it('covers the month from Monday to Sunday and no more', () => {
    expect(calendarWeeks(date('2026-12-26'), 'month').map(String)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28'
    ])
    // A February of four whole weeks.
    expect(calendarWeeks(date('2027-02-10'), 'month')).toHaveLength(4)
    expect(calendarWeeks(date('2026-08-01'), 'month')).toHaveLength(6)
    expect(calendarWeeks(date('2026-12-27'), 'week').map(String)).toEqual(['2026-12-21'])
  })
})

describe('calendarEntry', () => {
  it('is the due date alone unless spans show', () => {
    expect(entry('A', '2026-12-01', '2026-12-23', false).from.toString()).toBe('2026-12-23')
    expect(entry('A', '2026-12-01', '2026-12-23').from.toString()).toBe('2026-12-01')
  })

  it('leaves out a task without a due date, and a start that comes after it', () => {
    expect(calendarEntry(makeTask({ start: '2026-12-01', due: '' }), true)).toBeNull()
    expect(entry('A', '2026-12-25', '2026-12-23').from.toString()).toBe('2026-12-23')
  })
})

describe('weekSegments', () => {
  it('cuts entries at the week and gives overlapping ones lanes of their own', () => {
    const segments = weekSegments(
      [
        entry('one day', '2026-12-22', '2026-12-22'),
        entry('through', '2026-12-10', '2027-01-10'),
        entry('later', '2026-12-24', '2026-12-28'),
        entry('elsewhere', '2026-12-28', '2026-12-29')
      ],
      monday
    )
    expect(
      segments.map(({ task, column, days, lane, before, after }) => [task.title, column, days, lane, before, after])
    ).toEqual([
      ['through', 0, 7, 0, true, true],
      ['one day', 1, 1, 1, false, false],
      ['later', 3, 4, 1, false, true]
    ])
  })
})

describe('fitWeek', () => {
  const day = (count: number): CalendarEntry[] =>
    Array.from({ length: count }, (_, i) => entry(`T${i}`, '2026-12-23', '2026-12-23'))

  it('shows everything that fits', () => {
    const { shown, hidden } = fitWeek(weekSegments(day(3), monday), 3)
    expect(shown).toHaveLength(3)
    expect(hidden).toEqual([0, 0, 0, 0, 0, 0, 0])
  })

  it('gives the last row to the count when a day has more', () => {
    const { shown, hidden } = fitWeek(weekSegments(day(6), monday), 3)
    expect(shown).toHaveLength(2)
    expect(hidden[2]).toBe(4)
  })

  it('counts a bar left out on every day it covers', () => {
    const bars = [
      entry('A', '2026-12-21', '2026-12-27'),
      entry('B', '2026-12-21', '2026-12-27'),
      entry('C', '2026-12-21', '2026-12-22')
    ]
    const { shown, hidden } = fitWeek(weekSegments(bars, monday), 2)
    expect(shown.map(({ task }) => task.title)).toEqual(['A'])
    expect(hidden).toEqual([2, 2, 1, 1, 1, 1, 1])
  })
})

describe('duePatch', () => {
  it('moves the start only to keep it in front', () => {
    expect(duePatch(makeTask({ start: '2026-12-10' }), '2026-12-20')).toEqual({ due: '2026-12-20' })
    expect(duePatch(makeTask({ start: '2026-12-26' }), '2026-12-20')).toEqual({
      start: '2026-12-20',
      due: '2026-12-20'
    })
  })
})

it('gives tasks close in time different colors, the same ones every time', () => {
  const entries = ['a', 'b', 'c', 'd', 'e'].flatMap((id) => {
    const entry = calendarEntry(makeTask({ id, start: '2026-01-05', due: '2026-01-09' }), true)
    return entry ? [entry] : []
  })
  const colors = spreadColors(entries, 5)
  expect(new Set(colors.values()).size).toBe(5)
  expect(spreadColors([...entries].reverse(), 5)).toEqual(colors)
})

describe('calendarFrame', () => {
  const monday = Temporal.PlainDate.from('2026-12-21')
  const weeks = [monday, monday.add({ weeks: 1 })]
  const weekend = (day: Temporal.PlainDate): boolean => day.dayOfWeek > 5

  it('drops weekdays that are hidden throughout, and keeps one worked on some week', () => {
    expect(calendarFrame(weeks, weekend).columns).toEqual([0, 1, 2, 3, 4])
    const worked = calendarFrame(weeks, (day) => weekend(day) && day.toString() !== '2026-12-27')
    expect(worked.columns).toEqual([0, 1, 2, 3, 4, 6])
  })

  it('drops weeks without a day left, but never all of them', () => {
    expect(calendarFrame(weeks, (day) => day.toString() < '2026-12-28').weeks).toEqual([weeks[1]])
    expect(calendarFrame(weeks, () => true)).toEqual({ weeks, columns: [0, 1, 2, 3, 4, 5, 6] })
  })

  it('places tasks among the days that are left', () => {
    const entry = calendarEntry(makeTask({ start: '2026-12-25', due: '2026-12-28' }), true)
    if (!entry) throw new Error('no entry')
    expect(weekSegments([entry], monday, [0, 1, 2, 3, 4])[0]).toMatchObject({ column: 4, days: 1, after: true })
    const saturday = calendarEntry(makeTask({ due: '2026-12-26' }), true)
    expect(saturday && weekSegments([saturday], monday, [0, 1, 2, 3, 4])).toEqual([])
  })
})
