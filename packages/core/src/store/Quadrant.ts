import { parsePlainDate, today, type Temporal } from '../dates'
import type { PriorityConfig, Task } from '../types'

/** Where a task falls by importance and urgency, in the order they are worked through. */
export const QUADRANTS = ['do', 'plan', 'quick', 'later'] as const
export type Quadrant = (typeof QUADRANTS)[number]

export interface QuadrantRules {
  /** How many priorities, counted from the highest, are important. */
  importantRanks: number
  /** Days ahead within which a due date makes a task urgent. Overdue always does. */
  urgentDays: number
}

export function quadrantAt(important: boolean, urgent: boolean): Quadrant {
  if (important) return urgent ? 'do' : 'plan'
  return urgent ? 'quick' : 'later'
}

export const isImportantQuadrant = (quadrant: Quadrant): boolean => quadrant === 'do' || quadrant === 'plan'
export const isUrgentQuadrant = (quadrant: Quadrant): boolean => quadrant === 'do' || quadrant === 'quick'

export function importantPriorities(priorities: PriorityConfig[], ranks: number): PriorityConfig[] {
  return priorities.slice(0, Math.max(ranks, 0))
}

export function isUrgent(due: string, urgentDays: number, from: Temporal.PlainDate = today()): boolean {
  const date = parsePlainDate(due)
  return !!date && from.until(date, { largestUnit: 'day' }).days <= urgentDays
}

/** `due` is the date the task goes by, which may be one it takes from the task above it. */
export function quadrantOf(
  task: Pick<Task, 'priority'>,
  due: string,
  priorities: PriorityConfig[],
  rules: QuadrantRules,
  from?: Temporal.PlainDate
): Quadrant {
  const important = importantPriorities(priorities, rules.importantRanks).some(({ id }) => id === task.priority)
  return quadrantAt(important, isUrgent(due, rules.urgentDays, from))
}

/**
 * The priority a task takes when moved across the line between important and not: the nearest one
 * on the other side. Null where that side has none.
 */
export function priorityAcross(priorities: PriorityConfig[], ranks: number, important: boolean): string | null {
  const last = importantPriorities(priorities, ranks).length
  return priorities[important ? last - 1 : last]?.id ?? null
}

/** A task's own due date, or the nearest one above it. */
export function effectiveDue(task: Task, above: ReadonlyMap<string, Task>): string {
  const seen = new Set<string>()
  for (let at: Task | undefined = task; at && !seen.has(at.id); at = above.get(at.id)) {
    if (parsePlainDate(at.due)) return at.due
    seen.add(at.id)
  }
  return ''
}
