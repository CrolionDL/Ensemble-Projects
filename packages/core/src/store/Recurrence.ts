import { type Temporal, parsePlainDate, today } from '../dates'
import type { Recurrence, Task } from '../types'

export const REPEAT_INTERVALS = ['daily', 'weekly', 'monthly', 'yearly'] as const satisfies Recurrence['interval'][]

const UNIT = { daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' } as const

/** The day a repeating task counts from: its due date, else its start. */
export const repeatBase = (task: Pick<Task, 'start' | 'due'>): Temporal.PlainDate | null =>
  parsePlainDate(task.due) ?? parsePlainDate(task.start)

/** The next `count` days a task comes round again after its own, from today on and until it ends. */
export function nextRepeats(
  { interval, every, endDate }: Recurrence,
  base: Temporal.PlainDate,
  count: number,
  from: Temporal.PlainDate = today()
): Temporal.PlainDate[] {
  const unit = UNIT[interval]
  const step = Math.max(Math.round(every) || 1, 1)
  const end = parsePlainDate(endDate ?? '')
  const days: Temporal.PlainDate[] = []
  // Counted from the first day each time, so that the 31st comes back after a shorter month.
  const behind = base.until(from, { largestUnit: unit })[unit]
  for (let turn = Math.max(Math.floor(behind / step), 1); days.length < count; turn++) {
    const day = base.add({ [unit]: turn * step })
    if (end && day.toString() > end.toString()) break
    if (day.toString() >= from.toString()) days.push(day)
  }
  return days
}
