import { expect, it } from 'vitest'
import { Temporal } from '../dates'
import type { Recurrence } from '../types'
import { calendarGrid, readCalendarGrid } from './CalendarLayout'
import { nextRepeats } from './Recurrence'

const day = (iso: string) => Temporal.PlainDate.from(iso)
const next = (rule: Recurrence, base: string, from: string): string[] =>
  nextRepeats(rule, day(base), 3, day(from)).map(String)

it('lists the days a task comes round again', () => {
  expect(next({ interval: 'weekly', every: 2 }, '2027-01-04', '2027-01-04')).toEqual([
    '2027-01-18',
    '2027-02-01',
    '2027-02-15'
  ])
  expect(next({ interval: 'monthly', every: 1 }, '2027-01-31', '2027-02-01')).toEqual([
    '2027-02-28',
    '2027-03-31',
    '2027-04-30'
  ])
  expect(next({ interval: 'daily', every: 1 }, '2020-01-01', '2027-01-01')).toHaveLength(3)
  expect(next({ interval: 'daily', every: 1 }, '2020-01-01', '2027-01-01')[0]).toBe('2027-01-01')
  expect(next({ interval: 'daily', every: 1 }, '2027-02-01', '2027-01-01')[0]).toBe('2027-02-02')
})

it('stops at its end', () => {
  const rule: Recurrence = { interval: 'weekly', every: 1, endDate: '2027-01-12' }
  expect(next(rule, '2027-01-04', '2027-01-04')).toEqual(['2027-01-11'])
  expect(next(rule, '2027-01-04', '2027-03-01')).toEqual([])
})

it('keeps a calendar page to a size that can be read', () => {
  expect(calendarGrid(9, 0)).toBe('6x1')
  expect(calendarGrid(NaN, 9)).toBe('1x4')
  expect([readCalendarGrid('4x3'), readCalendarGrid('wide'), readCalendarGrid('99x2')]).toEqual(['4x3', '3x1', '6x2'])
})
