import { Temporal, parsePlainDate, today } from '../dates'
import { t, tn } from '../i18n'

/** Whose public holidays the plugin knows. `none` leaves only weekends. */
export const HOLIDAY_REGIONS = ['cn', 'none'] as const
export type HolidayRegion = (typeof HOLIDAY_REGIONS)[number]

/** What decides which days are worked. Days set by hand go before everything else. */
export interface WorkdaySettings {
  holidayRegion: HolidayRegion
  /** Days off set by hand, `YYYY-MM-DD`. */
  holidays: string[]
  /** Working days set by hand, `YYYY-MM-DD`. */
  workdays: string[]
  /** Whether the days left until a date take in today, and the date itself. */
  countFirstDay: boolean
  countLastDay: boolean
}

/** Days off, and days worked though they fall on a weekend, `YYYY-MM-DD`. */
export interface DayLists {
  holidays: readonly string[]
  workdays: readonly string[]
}

/** First day off, last day off, and the weekend days worked in exchange. */
type PublicHoliday = [name: string, from: string, to: string, ...worked: string[]]

/**
 * As the General Office of the State Council announces them each November for the next year:
 * https://www.gov.cn/zhengce/content/202611/content_7085101.htm (2027). Add a year once it is out.
 */
const CHINA: Record<number, PublicHoliday[]> = {
  2025: [
    ['元旦', '2025-01-01', '2025-01-01'],
    ['春节', '2025-01-28', '2025-02-04', '2025-01-26', '2025-02-08'],
    ['清明节', '2025-04-04', '2025-04-06'],
    ['劳动节', '2025-05-01', '2025-05-05', '2025-04-27'],
    ['端午节', '2025-05-31', '2025-06-02'],
    ['国庆节、中秋节', '2025-10-01', '2025-10-08', '2025-09-28', '2025-10-11']
  ],
  2026: [
    ['元旦', '2026-01-01', '2026-01-03', '2026-01-04'],
    ['春节', '2026-02-15', '2026-02-23', '2026-02-14', '2026-02-28'],
    ['清明节', '2026-04-04', '2026-04-06'],
    ['劳动节', '2026-05-01', '2026-05-05', '2026-05-09'],
    ['端午节', '2026-06-19', '2026-06-21'],
    ['中秋节', '2026-09-25', '2026-09-27'],
    ['国庆节', '2026-10-01', '2026-10-07', '2026-09-20', '2026-10-10']
  ],
  2027: [
    ['元旦', '2027-01-01', '2027-01-03'],
    ['春节', '2027-02-05', '2027-02-13', '2027-01-31', '2027-02-14'],
    ['清明节', '2027-04-03', '2027-04-05'],
    ['劳动节', '2027-05-01', '2027-05-05', '2027-05-08'],
    ['端午节', '2027-06-09', '2027-06-09'],
    ['中秋节', '2027-09-15', '2027-09-15'],
    ['国庆节', '2027-10-01', '2027-10-07', '2027-09-26', '2027-10-09']
  ]
}

/** Whether a year's holidays are known; without them only its weekends are off. */
export const knowsHolidays = (region: HolidayRegion, year: number): boolean => region === 'none' || year in CHINA

const CHINA_DAYS = new Map<string, { off: boolean; name: string }>()
for (const [name, from, to, ...worked] of Object.values(CHINA).flat()) {
  const last = Temporal.PlainDate.from(to)
  for (
    let day = Temporal.PlainDate.from(from);
    Temporal.PlainDate.compare(day, last) <= 0;
    day = day.add({ days: 1 })
  ) {
    CHINA_DAYS.set(day.toString(), { off: true, name })
  }
  for (const day of worked) CHINA_DAYS.set(day, { off: false, name })
}

export interface WorkDay {
  off: boolean
  /** Whether it was set by hand. */
  manual: boolean
  /** The public holiday that makes it a day off, or that it is worked in exchange for. */
  name: string
  /** Whether it is anything but an ordinary weekday or weekend. */
  special: boolean
}

const DAY = 86_400_000
const dayNumber = (date: Temporal.PlainDate): number => Date.UTC(date.year, date.month - 1, date.day) / DAY
/** Day 0, 1970-01-01, was a Thursday. */
const isWeekend = (day: number): boolean => (((day + 3) % 7) + 7) % 7 >= 5

export class WorkCalendar {
  private readonly off: ReadonlySet<string>
  private readonly worked: ReadonlySet<string>
  /** Days that go against their weekday, by number. */
  private readonly odd = new Map<number, boolean>()

  constructor(private readonly settings: WorkdaySettings) {
    this.off = new Set(settings.holidays)
    this.worked = new Set(settings.workdays)
    const known = settings.holidayRegion === 'cn' ? CHINA_DAYS.keys() : []
    for (const iso of new Set([...known, ...this.off, ...this.worked])) {
      const date = parsePlainDate(iso)
      if (date) this.odd.set(dayNumber(date), this.day(date).off)
    }
  }

  /** Every day that goes against its weekday or is a named holiday, for a page without this calendar. */
  exceptions(): DayLists {
    const known = this.settings.holidayRegion === 'cn' ? CHINA_DAYS.keys() : []
    const days = [...new Set([...known, ...this.off, ...this.worked])].filter((iso) => parsePlainDate(iso)).sort()
    const off = (iso: string): boolean => this.day(Temporal.PlainDate.from(iso)).off
    return { holidays: days.filter(off), workdays: days.filter((iso) => !off(iso)) }
  }

  /** What a day is, leaving out what was set by hand if `plain`. */
  day(date: Temporal.PlainDate, plain = false): WorkDay {
    const iso = date.toString()
    const known = this.settings.holidayRegion === 'cn' ? CHINA_DAYS.get(iso) : undefined
    const name = known?.name ?? ''
    if (!plain && (this.off.has(iso) || this.worked.has(iso))) {
      return { off: this.off.has(iso), manual: true, name, special: true }
    }
    return { off: known?.off ?? date.dayOfWeek > 5, manual: false, name, special: known !== undefined }
  }

  isOff(date: Temporal.PlainDate): boolean {
    return this.isOffDay(dayNumber(date))
  }

  private isOffDay(day: number): boolean {
    return this.odd.get(day) ?? isWeekend(day)
  }

  /**
   * Working days from `now` until `due`, either end counted as set. Past `due` it is minus the
   * working days since, which start the day after it.
   */
  daysLeft(due: Temporal.PlainDate, now: Temporal.PlainDate = today()): number {
    const [first, last] = [dayNumber(now), dayNumber(due)]
    let count = 0
    if (last < first) {
      for (let day = last + 1; day <= first; day++) if (!this.isOffDay(day)) count--
      return count
    }
    const { countFirstDay, countLastDay } = this.settings
    for (let day = first; day <= last; day++) {
      if ((day === first && !countFirstDay) || (day === last && !countLastDay)) continue
      if (!this.isOffDay(day)) count++
    }
    return count
  }

  /** "10 working days left" or "3 working days over". Empty without a date. */
  leftText(due: string, now: Temporal.PlainDate = today()): string {
    return this.describe(due, now, 'workdays.left', 'workdays.over')
  }

  /** The same for under a heading that says what is counted: "10 d" or "3 d over". */
  leftShort(due: string, now: Temporal.PlainDate = today()): string {
    return this.describe(due, now, 'workdays.leftShort', 'workdays.overShort')
  }

  private describe(
    due: string,
    now: Temporal.PlainDate,
    left: 'workdays.left' | 'workdays.leftShort',
    over: 'workdays.over' | 'workdays.overShort'
  ): string {
    const date = parsePlainDate(due)
    if (!date) return ''
    const days = this.daysLeft(date, now)
    return Temporal.PlainDate.compare(date, now) < 0 ? tn(over, -days) : tn(left, days)
  }

  /** Working days in a year. */
  daysIn(year: number): number {
    const [first, last] = [Date.UTC(year, 0, 1) / DAY, Date.UTC(year, 11, 31) / DAY]
    let count = 0
    for (let day = first; day <= last; day++) if (!this.isOffDay(day)) count++
    return count
  }
}

let made: { key: string; calendar: WorkCalendar } | null = null

/** The calendar for these settings, kept while they stay the same. */
export function workCalendar(settings: WorkdaySettings): WorkCalendar {
  const { holidayRegion, holidays, workdays, countFirstDay, countLastDay } = settings
  const own = { holidayRegion, holidays: [...holidays], workdays: [...workdays], countFirstDay, countLastDay }
  const key = JSON.stringify(own)
  if (made?.key !== key) made = { key, calendar: new WorkCalendar(own) }
  return made.calendar
}

/** Makes `date` a day off or a working day. What it is anyway needs no entry of its own. */
export function setWorkDay(settings: WorkdaySettings, date: Temporal.PlainDate, off: boolean): void {
  const iso = date.toString()
  const plain = workCalendar(settings).day(date, true).off
  const without = (list: string[]): string[] => list.filter((day) => day !== iso)
  settings.holidays = without(settings.holidays)
  settings.workdays = without(settings.workdays)
  if (plain === off) return
  const key = off ? 'holidays' : 'workdays'
  settings[key] = [...settings[key], iso].sort()
}

/** What to say about a day that isn't an ordinary one. Empty otherwise. */
export function workDayText({ off, manual, name, special }: WorkDay): string {
  if (!special) return ''
  const what = t(off ? 'workdays.dayOff' : 'workdays.dayWorked')
  if (manual) return `${what} · ${t('workdays.byHand')}`
  return off ? `${name} · ${what}` : `${t('workdays.inExchange', { name })}`
}
