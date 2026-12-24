import { type Temporal, parsePlainDate } from '../dates'
import { type StateThresholds, STATE_THRESHOLDS } from '../types'
import type { BaselineTask } from './Baseline'
import {
  type ProgressContext,
  type ProgressTask,
  categoryOf,
  countedTasks,
  milestonesProgress,
  taskProgress,
  tasksProgress,
  weighedTasks
} from './Progress'

/** What a plan is worked out from, on top of what progress needs. */
export interface PlanTask extends ProgressTask, Partial<StateThresholds> {
  completed?: string
  keyMilestone?: boolean
  subtasks: PlanTask[]
}

export interface PlanContext extends ProgressContext {
  /** The tasks of the baseline that applies, by id. */
  baseline: ReadonlyMap<string, BaselineTask>
  /** The task each subtask sits under, by the subtask's id, as `tasksAbove` lists them. */
  above: ReadonlyMap<string, PlanTask>
  /** YYYY-MM-DD. Work planned for this day counts as due by the end of it. */
  asOf: string
}

export type PlanState = 'on-track' | 'attention' | 'delayed'
/** Null means there is nothing to judge: no dates to go by, or no work that counts. */
export type PlanStatus = PlanState | 'no-baseline' | null

/** Where planned dates come from. `current` is a task the baseline holds no finish date for. */
export type PlanBasis = 'baseline' | 'current' | 'none'

export interface PlannedDates {
  basis: PlanBasis
  start: string
  due: string
}

/** Only a milestone can be a key one; the mark lies dormant on any other type. */
export function isKeyMilestone(task: Pick<PlanTask, 'type' | 'keyMilestone'>): boolean {
  return task.type === 'milestone' && task.keyMilestone === true
}

/** Which task each subtask sits under, at any depth. */
export function tasksAbove(tasks: PlanTask[], above = new Map<string, PlanTask>()): Map<string, PlanTask> {
  for (const task of tasks) {
    for (const subtask of task.subtasks) above.set(subtask.id, task)
    tasksAbove(task.subtasks, above)
  }
  return above
}

function hasOwnPlan(task: PlanTask, ctx: PlanContext): boolean {
  return [ctx.baseline.get(task.id)?.due, task.due].some((due) => due && parsePlainDate(due))
}

/**
 * The task whose dates `task` is held to: itself, or the nearest one above it with a finish
 * date when it has none, in the baseline or now. Null when nothing above has one either.
 */
function datedBy(task: PlanTask, ctx: PlanContext): PlanTask | null {
  const seen = new Set<string>()
  let at: PlanTask | undefined = task
  while (at && !hasOwnPlan(at, ctx)) {
    // Two notes with one id could otherwise lead round in circles.
    if (seen.has(at.id)) return null
    seen.add(at.id)
    at = ctx.above.get(at.id)
  }
  return at ?? null
}

/**
 * The baseline's dates, else the current ones. A subtask without a finish date takes both
 * its dates from the task it helps finish. Without any there is no plan.
 */
export function plannedDates(task: PlanTask, ctx: PlanContext): PlannedDates {
  const source = datedBy(task, ctx)
  if (!source) return { basis: 'none', start: '', due: '' }
  const fixed = ctx.baseline.get(source.id)
  const [basis, dates]: [PlanBasis, { start: string; due: string }] =
    fixed && parsePlainDate(fixed.due) ? ['baseline', fixed] : ['current', source]
  // A milestone has a day rather than a stretch, whatever start is left on it.
  return { basis, start: source.type === 'milestone' ? '' : dates.start, due: dates.due }
}

const daysBetween = (from: Temporal.PlainDate, to: Temporal.PlainDate): number =>
  from.until(to, { largestUnit: 'day' }).days

/**
 * Percent that should be done by the end of `asOf`, growing evenly over calendar days with
 * both ends counted. A missing or later start leaves the finish date as the only day. Null
 * without a finish date.
 */
export function elapsedPercent(start: string, due: string, asOf: string): number | null {
  const to = parsePlainDate(due)
  const now = parsePlainDate(asOf)
  if (!to || !now) return null
  const from = parsePlainDate(start) ?? to
  const span = Math.max(daysBetween(from, to) + 1, 1)
  const left = Math.max(daysBetween(now, to), 0)
  return Math.max(((span - left) * 100) / span, 0)
}

/** Expected completion across sibling tasks, taken over the same tasks and weights as `tasksProgress`. */
export function tasksExpected(tasks: PlanTask[], ctx: PlanContext): number | null {
  return tasksProgress(tasks, ctx, (task) => taskExpected(task, ctx))
}

/** The counterpart of `milestonesProgress`, for a project holding nothing but milestones. */
export function milestonesExpected(tasks: PlanTask[], ctx: PlanContext): number | null {
  return milestonesProgress(tasks, ctx, (task) => taskExpected(task, ctx))
}

/**
 * What a task should have reached, 0-100 unrounded, from its subtasks where they count. A
 * task without a finish date, on itself or above it, is expected to be where it is: it can
 * be neither ahead nor behind, and stays in the total on both sides.
 */
export function taskExpected(task: PlanTask, ctx: PlanContext): number {
  const fromSubtasks = tasksExpected(task.subtasks, ctx)
  if (fromSubtasks !== null) return fromSubtasks
  const planned = plannedDates(task, ctx)
  const start = task.type === 'milestone' ? '' : planned.start
  return elapsedPercent(start, planned.due, ctx.asOf) ?? taskProgress(task, ctx)
}

/** Whether any date stands behind a task's expected completion. */
function hasPlan(task: PlanTask, ctx: PlanContext): boolean {
  const counted = weighedTasks(task.subtasks, ctx)
  if (counted.length) return counted.some((entry) => hasPlan(entry.task, ctx))
  return plannedDates(task, ctx).basis !== 'none'
}

/** The same across a project's own top-level tasks. */
export function tasksHavePlan(tasks: PlanTask[], ctx: PlanContext): boolean {
  const counted = weighedTasks(tasks, ctx)
  if (counted.length) return counted.some((entry) => hasPlan(entry.task, ctx))
  return countedTasks(tasks, ctx).some((task) => hasPlan(task, ctx))
}

/**
 * When a task finishes as things stand: the day it was completed, or its due date, moved up
 * to `asOf` once that has passed. One held to the dates of a task above it is due with it.
 */
export function forecastFinish(task: PlanTask, ctx: PlanContext): string {
  const due = datedBy(task, ctx)?.due ?? ''
  if (categoryOf(task, ctx) === 'done') return task.completed || due
  return parsePlainDate(due) && due > ctx.asOf ? due : ctx.asOf
}

/** Days a task finishes, or looks set to finish, after its planned date. Null without one. */
export function delayDays(task: PlanTask, ctx: PlanContext): number | null {
  const planned = parsePlainDate(plannedDates(task, ctx).due)
  const finish = parsePlainDate(forecastFinish(task, ctx))
  if (!planned) return null
  return finish ? Math.max(daysBetween(planned, finish), 0) : 0
}

/** Adding up weights leaves an error in the last digits, which must not tip a lag over its threshold. */
const FLOAT_SLACK = 1e-9

/** The worse of the two readings. `lag` is expected minus actual, unrounded. */
export function judge(lag: number, days: number | null, thresholds: StateThresholds): PlanState {
  const lagPast = (limit: number): boolean => lag > limit + FLOAT_SLACK
  const daysPast = (limit: number | false): boolean => limit !== false && days !== null && days > limit
  if (lagPast(thresholds.delayedLag) || daysPast(thresholds.delayedDays)) return 'delayed'
  if (lagPast(thresholds.attentionLag) || daysPast(thresholds.attentionDays)) return 'attention'
  return 'on-track'
}

export interface TaskPlan extends PlannedDates {
  actual: number
  /** Null in a project without a baseline, and for work that is cancelled or put away unfinished. */
  expected: number | null
  /** Actual minus expected, so negative is behind. */
  deviation: number | null
  /** Null without a planned finish. */
  delayDays: number | null
  state: PlanStatus
  /** Added after the baseline was set, or without a finish date in it. */
  unbaselined: boolean
}

/** Whether the baseline is missing something that a task's expected completion needs. */
function isUnbaselined(task: PlanTask, ctx: PlanContext): boolean {
  if (!ctx.baseline.has(task.id)) return true
  return !weighedTasks(task.subtasks, ctx).length && plannedDates(task, ctx).basis === 'current'
}

/** A counted task's plan in a project that has a baseline. */
export function taskPlan(task: PlanTask, ctx: PlanContext, projectThresholds: StateThresholds): TaskPlan {
  const actual = taskProgress(task, ctx)
  const expected = taskExpected(task, ctx)
  const days = delayDays(task, ctx)
  const thresholds = resolveThresholds(projectThresholds, [task])
  return {
    ...plannedDates(task, ctx),
    actual,
    expected,
    deviation: actual - expected,
    delayDays: days,
    state: hasPlan(task, ctx) ? judge(expected - actual, days, thresholds) : null,
    unbaselined: isUnbaselined(task, ctx)
  }
}

/** Every task that counts at any depth. What sits under cancelled work is left out with it. */
export function liveTasks<T extends PlanTask & { subtasks: T[] }>(tasks: T[], ctx: ProgressContext): T[] {
  return countedTasks(tasks, ctx).flatMap((task) => [task, ...liveTasks(task.subtasks, ctx)])
}

export function unbaselinedTasks<T extends PlanTask & { subtasks: T[] }>(tasks: T[], ctx: PlanContext): T[] {
  return liveTasks(tasks, ctx).filter((task) => isUnbaselined(task, ctx))
}

/** Tasks whose missing dates keep them out of every comparison. */
export function undatedTasks<T extends PlanTask & { subtasks: T[] }>(tasks: T[], ctx: PlanContext): T[] {
  return liveTasks(tasks, ctx).filter(
    (task) =>
      !weighedTasks(task.subtasks, ctx).length &&
      (isKeyMilestone(task) || weighedTasks([task], ctx).length > 0) &&
      plannedDates(task, ctx).basis === 'none'
  )
}

function readLag(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined
}

/** `false` turns a day threshold off where a level above has one on. */
function readDays(raw: unknown): number | false | undefined {
  if (raw === false || raw === 'off') return false
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : undefined
}

/** The thresholds a task, config or settings object holds, malformed ones left out. */
export function readThresholds(raw: Record<string, unknown>): Partial<StateThresholds> {
  const out: Partial<StateThresholds> = {}
  const attentionLag = readLag(raw.attentionLag)
  if (attentionLag !== undefined) out.attentionLag = attentionLag
  const delayedLag = readLag(raw.delayedLag)
  if (delayedLag !== undefined) out.delayedLag = delayedLag
  const attentionDays = readDays(raw.attentionDays)
  if (attentionDays !== undefined) out.attentionDays = attentionDays
  const delayedDays = readDays(raw.delayedDays)
  if (delayedDays !== undefined) out.delayedDays = delayedDays
  return out
}

/** Only the thresholds that are set, for writing to a note. */
export function pickThresholds(from: Partial<StateThresholds>): Partial<StateThresholds> {
  return Object.fromEntries(STATE_THRESHOLDS.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]))
}

/** Nearest wins, each threshold on its own. `layers` runs from the root project down to the task. */
export function resolveThresholds(
  global: StateThresholds,
  layers: (Partial<StateThresholds> | undefined)[]
): StateThresholds {
  const { attentionLag, delayedLag, attentionDays, delayedDays } = global
  return Object.assign(
    { attentionLag, delayedLag, attentionDays, delayedDays },
    ...layers.map((layer) => pickThresholds(layer ?? {}))
  ) as StateThresholds
}
