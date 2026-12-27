import { parsePlainDate, today } from '../dates'
import {
  type ProgressMode,
  type ProgressRules,
  type ProgressScale,
  type StatusCategory,
  type StatusConfig,
  type TaskType,
  PROGRESS_MODES,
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
  progressMode?: ProgressMode
  checkEvery?: number
  checkedOn?: string
  subtasks: ProgressTask[]
}

export interface ProgressContext extends ProgressRules {
  statuses: StatusConfig[]
  /**
   * How far the tasks handed down to sub-projects are together. Null for a task that has none.
   * Their projects count that work, so the task they came from is left out of its own project's.
   */
  copiesProgress?: (taskId: string) => number | null
}

const isHandedDown = (task: ProgressTask, ctx: ProgressContext): boolean =>
  (ctx.copiesProgress?.(task.id) ?? null) !== null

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
  if (isHandedDown(task, ctx)) return 0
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
    (task) => task.type === 'milestone' && task.progressWeight === undefined && !isHandedDown(task, ctx)
  )
  return weightedAverage(milestones.map((task) => ({ value: valueOf(task), weight: 1 })))
}

/**
 * Percent of the days gone by the end of `asOf`, growing evenly over calendar days with both
 * ends counted. A missing or later start leaves the finish date as the only day. Null
 * without a finish date.
 */
export function elapsedPercent(start: string, due: string, asOf: string): number | null {
  const to = parsePlainDate(due)
  const now = parsePlainDate(asOf)
  if (!to || !now) return null
  const span = spanDays(start, due)
  const left = Math.max(now.until(to, { largestUnit: 'day' }).days, 0)
  return Math.max(((span - left) * 100) / span, 0)
}

export function progressModeOf(task: ProgressTask, ctx: ProgressContext): ProgressMode {
  return task.type === 'milestone' ? 'manual' : (task.progressMode ?? ctx.progressMode)
}

/** Null for a task kept by hand, and for one without both dates to go by. */
function progressByDate(task: ProgressTask, ctx: ProgressContext): number | null {
  if (progressModeOf(task, ctx) !== 'by-date' || !parsePlainDate(task.start)) return null
  return elapsedPercent(task.start, task.due, today().toString())
}

export type ProgressSource = 'done' | 'copies' | 'subtasks' | 'by-date' | 'own'

/** Where a task's progress comes from: its status, what it was handed down as, its subtasks, its dates, or the number typed into it. */
export function progressSource(task: ProgressTask, ctx: ProgressContext): ProgressSource {
  if (categoryOf(task, ctx) === 'done') return 'done'
  if (isHandedDown(task, ctx)) return 'copies'
  if (tasksProgress(task.subtasks, ctx) !== null) return 'subtasks'
  return progressByDate(task, ctx) === null ? 'own' : 'by-date'
}

/** One task's progress, 0-100 unrounded. Only a finished task passes the ceiling. */
export function taskProgress(task: ProgressTask, ctx: ProgressContext): number {
  if (categoryOf(task, ctx) === 'done') return 100
  const value =
    ctx.copiesProgress?.(task.id) ?? tasksProgress(task.subtasks, ctx) ?? progressByDate(task, ctx) ?? task.progress
  return Math.max(0, Math.min(value, task.progressCeiling ?? ctx.progressCeiling))
}

/** The tasks behind a total whose progress is reckoned from their dates, at any depth. */
export function tasksByDate<T extends ProgressTask & { subtasks: T[] }>(tasks: T[], ctx: ProgressContext): T[] {
  return weighedTasks(tasks, ctx).flatMap(({ task }) => {
    const source = progressSource(task, ctx)
    if (source === 'subtasks') return tasksByDate(task.subtasks, ctx)
    return source === 'by-date' ? [task] : []
  })
}

/**
 * Days since the progress of a task kept by hand was last looked at, once that is as long as
 * it asks for. Null while nothing is due. Only work under way is asked about: what hasn't
 * begun or is finished has nothing to look at.
 */
export function checkDue(task: ProgressTask, ctx: ProgressContext): number | null {
  const every = task.checkEvery ?? ctx.checkEvery
  if (every <= 0 || task.type === 'milestone' || task.archived) return null
  if (categoryOf(task, ctx) !== 'in-progress' || progressSource(task, ctx) !== 'own') return null
  // Never looked at: counted from when it began.
  const since = [task.checkedOn ?? '', task.start]
    .filter((date) => parsePlainDate(date))
    .sort()
    .at(-1)
  const from = since ? parsePlainDate(since) : null
  if (!from) return null
  const days = from.until(today(), { largestUnit: 'day' }).days
  return days >= every ? days : null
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

export function readProgressMode(raw: unknown): ProgressMode | undefined {
  return PROGRESS_MODES.find((known) => known === raw)
}

/** Whole days, up to a year. */
export function readCheckEvery(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 365 ? raw : undefined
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
  const mode = readProgressMode(raw.progressMode)
  if (mode) rules.progressMode = mode
  const every = readCheckEvery(raw.checkEvery)
  if (every !== undefined) rules.checkEvery = every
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
    progressCeiling: nearest('progressCeiling'),
    progressMode: nearest('progressMode'),
    checkEvery: nearest('checkEvery')
  }
}
