import { parsePlainDate } from '../dates'
import {
  type ProgressRules,
  type ProgressScale,
  type StatusCategory,
  type StatusConfig,
  type TaskType,
  PROGRESS_ROLLUPS
} from '../types'

/** What progress is worked out from. Both a loaded task and an indexed one fit it. */
export interface ProgressTask {
  id: string
  type: TaskType
  status: string
  progress: number
  start: string
  due: string
  archived?: boolean
  progressWeight?: number
  progressScale?: ProgressScale
  progressCeiling?: number
  subtasks: ProgressTask[]
}

export interface ProgressContext extends ProgressRules {
  statuses: StatusConfig[]
}

/**
 * The category a status counts as. `complete` stays the authority, since the rest of the
 * app and older vaults only know that flag; a category contradicting it is ignored.
 */
export function statusCategory(status: StatusConfig | undefined): StatusCategory {
  if (!status) return 'in-progress'
  const set = status.category
  if (status.complete) {
    if (set === 'done' || set === 'cancelled') return set
    return status.id === 'cancelled' ? 'cancelled' : 'done'
  }
  if (set === 'not-started' || set === 'in-progress') return set
  return status.id === 'todo' ? 'not-started' : 'in-progress'
}

export function setStatusCategory(status: StatusConfig, category: StatusCategory): void {
  status.category = category
  status.complete = category === 'done' || category === 'cancelled'
}

export function categoryOf(task: ProgressTask, ctx: ProgressContext): StatusCategory {
  return statusCategory(ctx.statuses.find((status) => status.id === task.status))
}

/** Calendar days covered, both ends included. A missing or reversed date counts as one day. */
export function spanDays(start: string, due: string): number {
  const from = parsePlainDate(start)
  const to = parsePlainDate(due)
  if (!from || !to) return 1
  return Math.max(from.until(to, { largestUnit: 'day' }).days + 1, 1)
}

export interface Weighted {
  value: number
  weight: number
}

/** Null when nothing carries weight. */
export function weightedAverage(items: Weighted[]): number | null {
  let sum = 0
  let weight = 0
  for (const item of items) {
    sum += item.value * item.weight
    weight += item.weight
  }
  return weight > 0 ? sum / weight : null
}

/** A milestone marks a date rather than work, so it only counts once given a weight of its own. */
function taskWeight(task: ProgressTask, ctx: ProgressContext): number {
  const own = task.progressWeight
  if (own === 0 || (task.type === 'milestone' && own === undefined)) return 0
  if (ctx.progressRollup === 'average') return 1
  if (ctx.progressRollup === 'duration') return task.type === 'milestone' ? 1 : spanDays(task.start, task.due)
  return own ?? ctx.defaultTaskWeight
}

/**
 * The tasks progress is taken over. Cancelled work leaves the total. Finished work that
 * was archived stays in it, or tidying up would push a project's progress backwards.
 */
export function countedTasks<T extends ProgressTask>(tasks: T[], ctx: ProgressContext): T[] {
  return tasks.filter((task) => {
    const category = categoryOf(task, ctx)
    return category !== 'cancelled' && (!task.archived || category === 'done')
  })
}

/** The sibling tasks that carry weight, with how much each carries. */
export function weighedTasks<T extends ProgressTask>(tasks: T[], ctx: ProgressContext): { task: T; weight: number }[] {
  return countedTasks(tasks, ctx)
    .map((task) => ({ task, weight: taskWeight(task, ctx) }))
    .filter(({ weight }) => weight > 0)
}

/**
 * Progress across sibling tasks, 0-100 unrounded. Null when none of them count. Another
 * `valueOf` adds up something else over exactly the same tasks and weights.
 */
export function tasksProgress<T extends ProgressTask>(
  tasks: T[],
  ctx: ProgressContext,
  valueOf: (task: T) => number = (task) => taskProgress(task, ctx)
): number | null {
  return weightedAverage(weighedTasks(tasks, ctx).map(({ task, weight }) => ({ value: valueOf(task), weight })))
}

/** For a project holding nothing but milestones, where they are all there is to go by. */
export function milestonesProgress<T extends ProgressTask>(
  tasks: T[],
  ctx: ProgressContext,
  valueOf: (task: T) => number = (task) => taskProgress(task, ctx)
): number | null {
  const milestones = countedTasks(tasks, ctx).filter(
    (task) => task.type === 'milestone' && task.progressWeight === undefined
  )
  return weightedAverage(milestones.map((task) => ({ value: valueOf(task), weight: 1 })))
}

export type ProgressSource = 'done' | 'subtasks' | 'own'

/** Where a task's progress comes from: its status, its subtasks, or the number typed into it. */
export function progressSource(task: ProgressTask, ctx: ProgressContext): ProgressSource {
  if (categoryOf(task, ctx) === 'done') return 'done'
  return tasksProgress(task.subtasks, ctx) === null ? 'own' : 'subtasks'
}

/** One task's progress, 0-100 unrounded. Only a finished task passes the ceiling. */
export function taskProgress(task: ProgressTask, ctx: ProgressContext): number {
  if (categoryOf(task, ctx) === 'done') return 100
  const value = tasksProgress(task.subtasks, ctx) ?? task.progress
  return Math.max(0, Math.min(value, task.progressCeiling ?? ctx.progressCeiling))
}

export function shownProgress(task: ProgressTask, ctx: ProgressContext): number {
  return Math.round(taskProgress(task, ctx))
}

/** The values a scale offers: every multiple of a step, or the listed levels, always with both ends. */
export function scaleValues(scale: ProgressScale): number[] {
  if (Array.isArray(scale)) return [...new Set([0, ...scale, 100])].sort((a, b) => a - b)
  const values: number[] = []
  for (let value = 0; value < 100; value += scale) values.push(value)
  return [...values, 100]
}

/** What can be picked for a task that is still open. */
export function progressChoices(task: ProgressTask, ctx: ProgressContext): number[] {
  const ceiling = task.progressCeiling ?? ctx.progressCeiling
  return scaleValues(task.progressScale ?? ctx.progressScale).filter((value) => value <= ceiling)
}

export function readWeight(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined
}

export function readCeiling(raw: unknown): number | undefined {
  return typeof raw === 'number' && raw >= 0 && raw <= 100 ? raw : undefined
}

export function readScale(raw: unknown): ProgressScale | undefined {
  if (Array.isArray(raw)) {
    const levels = raw.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100)
    return levels.length && levels.length === raw.length ? [...new Set(levels)].sort((a, b) => a - b) : undefined
  }
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 100 ? raw : undefined
}

/** One number is a step; several are the levels themselves. Undefined when it is neither. */
export function parseScale(text: string): ProgressScale | undefined {
  const parts = text
    .split(/[\s,，、/%]+/)
    .filter(Boolean)
    .map(Number)
  return readScale(parts.length === 1 ? parts[0] : parts)
}

export function formatScale(scale: ProgressScale): string {
  return Array.isArray(scale) ? scale.join(', ') : String(scale)
}

/** The progress rules a config or settings object holds, malformed ones left out. */
export function readProgressRules(raw: Record<string, unknown>): Partial<ProgressRules> {
  const rules: Partial<ProgressRules> = {}
  const rollup = PROGRESS_ROLLUPS.find((known) => known === raw.progressRollup)
  if (rollup) rules.progressRollup = rollup
  const weight = readWeight(raw.defaultTaskWeight)
  if (weight !== undefined) rules.defaultTaskWeight = weight
  const scale = readScale(raw.progressScale)
  if (scale !== undefined) rules.progressScale = scale
  const ceiling = readCeiling(raw.progressCeiling)
  if (ceiling !== undefined) rules.progressCeiling = ceiling
  return rules
}

/** Nearest wins: `layers` runs from the global settings down to the project itself. */
export function resolveProgressRules(
  global: ProgressRules,
  layers: (Partial<ProgressRules> | undefined)[]
): ProgressRules {
  const nearest = <K extends keyof ProgressRules>(key: K): ProgressRules[K] => {
    for (let i = layers.length - 1; i >= 0; i--) {
      const value = layers[i]?.[key]
      if (value !== undefined) return value
    }
    return global[key]
  }
  return {
    progressRollup: nearest('progressRollup'),
    defaultTaskWeight: nearest('defaultTaskWeight'),
    progressScale: nearest('progressScale'),
    progressCeiling: nearest('progressCeiling')
  }
}
