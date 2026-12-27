import { describe, expect, it } from 'vitest'
import { Temporal } from '../dates'
import { type WorkdaySettings, WorkCalendar, setWorkDay, workCalendar } from './WorkCalendar'

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso)
const settings = (over: Partial<WorkdaySettings> = {}): WorkdaySettings => ({
  holidayRegion: 'cn',
  holidays: [],
  workdays: [],
  countFirstDay: true,
  countLastDay: true,
  ...over
})

describe('WorkCalendar', () => {
  it('takes in public holidays and the weekend days worked in exchange', () => {
    const calendar = new WorkCalendar(settings())
    expect(calendar.isOff(date('2027-02-05'))).toBe(true)
    expect(calendar.isOff(date('2027-02-14'))).toBe(false)
    expect(calendar.isOff(date('2027-02-20'))).toBe(true)
    expect(calendar.daysLeft(date('2027-02-19'), date('2027-02-01'))).toBe(10)
    expect(new WorkCalendar(settings({ holidayRegion: 'none' })).daysLeft(date('2027-02-19'), date('2027-02-01'))).toBe(
      15
    )
  })

  it('adds up to the working days the official notices leave', () => {
    const calendar = new WorkCalendar(settings())
    expect([2025, 2026, 2027].map((year) => calendar.daysIn(year))).toEqual([248, 248, 248])
  })

  it('counts either end only as set', () => {
    const left = (countFirstDay: boolean, countLastDay: boolean, due = '2027-03-05'): number =>
      new WorkCalendar(settings({ countFirstDay, countLastDay })).daysLeft(date(due), date('2027-03-01'))
    expect([left(true, true), left(true, false), left(false, true), left(false, false)]).toEqual([5, 4, 4, 3])
    expect(left(true, true, '2027-03-01')).toBe(1)
    expect(left(true, false, '2027-03-01')).toBe(0)
  })

  it('counts what a date is over by from the day after it', () => {
    const calendar = new WorkCalendar(settings())
    expect(calendar.daysLeft(date('2027-03-05'), date('2027-03-08'))).toBe(-1)
    expect(calendar.daysLeft(date('2027-03-05'), date('2027-03-07'))).toBe(0)
  })

  it('puts days set by hand first, and drops them once they say nothing new', () => {
    const own = settings()
    setWorkDay(own, date('2027-02-05'), false)
    setWorkDay(own, date('2027-03-01'), true)
    expect(own).toMatchObject({ workdays: ['2027-02-05'], holidays: ['2027-03-01'] })
    expect(workCalendar(own).day(date('2027-02-05'))).toMatchObject({ off: false, manual: true })
    setWorkDay(own, date('2027-02-05'), true)
    setWorkDay(own, date('2027-03-01'), false)
    expect(own).toMatchObject({ workdays: [], holidays: [] })
  })
})
