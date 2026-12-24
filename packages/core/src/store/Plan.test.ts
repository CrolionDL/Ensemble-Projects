import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, makeTask, type Task } from '../types'
import type { BaselineTask } from './Baseline'
import {
  type PlanContext,
  delayDays,
  elapsedPercent,
  judge,
  readThresholds,
  resolveThresholds,
  taskPlan,
  tasksAbove,
  tasksExpected,
  tasksHavePlan,
  unbaselinedTasks,
  undatedTasks
} from './Plan'
import { tasksProgress } from './Progress'

const entry = (id: string, start: string, due: string): BaselineTask => ({
  id,
  title: id,
  type: 'task',
  start,
  due,
  key: false
})
const context = (asOf: string, baseline: BaselineTask[] = [], over: Partial<PlanContext> = {}): PlanContext => ({
  ...DEFAULT_SETTINGS,
  statuses: DEFAULT_STATUSES,
  asOf,
  baseline: new Map(baseline.map((task) => [task.id, task])),
  above: new Map(),
  ...over
})
const task = (id: string, over: Partial<Task> = {}): Task =>
  makeTask({ id, title: id, status: 'in-progress', start: '', due: '', ...over })

describe('elapsedPercent', () => {
  it('grows evenly over calendar days, both ends counted', () => {
    const at = (day: string) => elapsedPercent('2026-01-01', '2026-01-10', day)
    expect(at('2025-12-31')).toBe(0)
    expect(at('2026-01-01')).toBe(10)
    expect(at('2026-01-04')).toBe(40)
    expect(at('2026-01-10')).toBe(100)
    expect(at('2026-02-01')).toBe(100)
  })

  it('goes by the finish date alone when the start is missing or after it', () => {
    for (const start of ['', '2026-01-20', 'soon']) {
      expect(elapsedPercent(start, '2026-01-10', '2026-01-09')).toBe(0)
      expect(elapsedPercent(start, '2026-01-10', '2026-01-10')).toBe(100)
    }
    expect(elapsedPercent('2026-01-01', '', '2026-01-10')).toBeNull()
  })
})

describe('tasksExpected', () => {
  it('holds a task to its baseline whatever its dates are now', () => {
    const ctx = context('2026-01-04', [entry('a', '2026-01-01', '2026-01-10')])
    expect(tasksExpected([task('a', { start: '2026-01-01', due: '2026-01-10' })], ctx)).toBe(40)
    expect(tasksExpected([task('a', { start: '2026-03-01', due: '2026-03-31' })], ctx)).toBe(40)
  })

  it('goes over the same tasks and weights as progress', () => {
    const window = { start: '2026-01-01', due: '2026-01-10' }
    const tasks = [
      task('heavy', { ...window, progress: 40, progressWeight: 3 }),
      task('later', { start: '2026-02-01', due: '2026-02-10' }),
      task('cancelled', { ...window, status: 'cancelled' }),
      task('unweighted', { ...window, progressWeight: 0 }),
      task('milestone', { type: 'milestone', due: '2026-01-02' }),
      task('put-away', { ...window, archived: true }),
      task('parent', {
        ...window,
        subtasks: [task('s1', { ...window, progress: 80 }), task('s2', { due: '2026-02-01', progressWeight: 3 })]
      })
    ]
    const ctx = context('2026-01-04')
    // (3 x 40 + 1 x 0 + 1 x (40 / 4)) / 5
    expect(tasksExpected(tasks, ctx)).toBe(26)
    // (3 x 40 + 0 + 80 / 4) / 5
    expect(tasksProgress(tasks, ctx)).toBe(28)
    expect(tasksExpected([tasks[2], tasks[3]], ctx)).toBeNull()
  })

  it('keeps counting finished work that was archived', () => {
    const done = task('a', { start: '2026-01-01', due: '2026-01-10', status: 'done', archived: true })
    expect(tasksExpected([done], context('2026-01-04'))).toBe(40)
  })

  it('expects a task without a finish date to be where it is', () => {
    const undated = task('a', { progress: 30, start: '2026-01-01' })
    const ctx = context('2026-01-04', [entry('a', '', '')])
    expect(tasksExpected([undated], ctx)).toBe(30)
    expect(tasksHavePlan([undated], ctx)).toBe(false)
    expect(undatedTasks([undated], ctx).map((t) => t.id)).toEqual(['a'])
    expect(unbaselinedTasks([undated], ctx)).toEqual([])
    expect(taskPlan(undated, ctx, DEFAULT_SETTINGS).state).toBeNull()
  })
})

describe('subtasks without a finish date', () => {
  const parent = (subtasks: Task[], over: Partial<Task> = {}): Task =>
    task('p', { start: '2026-12-21', due: '2027-01-31', subtasks, ...over })
  const baseline = [entry('p', '2026-12-21', '2027-01-31'), entry('s', '', '')]
  const under = (root: Task, asOf = '2026-12-25', fixed = baseline): PlanContext =>
    context(asOf, fixed, { above: tasksAbove([root]) })
  const planOf = (of: Task, ctx: PlanContext) => taskPlan(of, ctx, DEFAULT_SETTINGS)

  it('go by the planned dates of the task above', () => {
    const sub = task('s', { progress: 50 })
    const root = parent([sub])
    const ctx = under(root)
    const held = { basis: 'baseline', start: '2026-12-21', due: '2027-01-31', delayDays: 0, unbaselined: false }
    for (const plan of [planOf(sub, ctx), planOf(root, ctx)]) {
      expect(plan).toMatchObject({ ...held, actual: 50, state: 'on-track' })
      expect(plan.expected).toBeCloseTo(500 / 42, 10)
    }
    expect(tasksHavePlan([root], ctx)).toBe(true)
    expect(undatedTasks([root], ctx)).toEqual([])
    expect(unbaselinedTasks([root], ctx)).toEqual([])
  })

  it('show how far behind the task above is once it is due', () => {
    const sub = task('s')
    const root = parent([sub])
    const ctx = under(root, '2027-02-03')
    for (const of of [sub, root]) {
      expect(planOf(of, ctx)).toMatchObject({ actual: 0, expected: 100, delayDays: 3, state: 'delayed' })
    }
  })

  it('look further up until a task has a finish date', () => {
    const leaf = task('leaf', { start: '2026-12-30' })
    const root = parent([task('s', { subtasks: [leaf] })])
    const ctx = under(root)
    expect(planOf(leaf, ctx)).toMatchObject({ basis: 'baseline', start: '2026-12-21', due: '2027-01-31' })
    expect(tasksExpected([root], ctx)).toBeCloseTo(500 / 42, 10)
    // The nearest one wins over the ones above it.
    const nearer = parent([task('s', { start: '2026-12-25', due: '2026-12-26', subtasks: [leaf] })])
    expect(planOf(leaf, under(nearer))).toMatchObject({ basis: 'current', due: '2026-12-26', expected: 50 })
  })

  it('stay undated when nothing above has a finish date', () => {
    const leaf = task('leaf', { progress: 30 })
    const root = task('p', { subtasks: [task('s', { subtasks: [leaf] })] })
    const ctx = under(root, '2026-12-25', [])
    expect(planOf(leaf, ctx)).toMatchObject({ basis: 'none', expected: 30, delayDays: null, state: null })
    expect(tasksHavePlan([root], ctx)).toBe(false)
    expect(undatedTasks([root], ctx).map((t) => t.id)).toEqual(['leaf'])
  })

  it('keep to the baseline when the task above is rescheduled', () => {
    const sub = task('s')
    const ctx = under(parent([sub], { start: '2027-02-01', due: '2027-02-10' }))
    const plan = planOf(sub, ctx)
    expect(plan).toMatchObject({ basis: 'baseline', start: '2026-12-21', due: '2027-01-31', delayDays: 10 })
    expect(plan.expected).toBeCloseTo(500 / 42, 10)
  })

  it('are still named when added after the baseline', () => {
    const added = task('added')
    const root = parent([added])
    const ctx = under(root)
    expect(planOf(added, ctx)).toMatchObject({ basis: 'baseline', due: '2027-01-31', unbaselined: true })
    expect(unbaselinedTasks([root], ctx)).toEqual([added])
    expect(undatedTasks([root], ctx)).toEqual([])
  })

  it('keep their own date when they have one', () => {
    const sub = task('s', { start: '2026-12-25', due: '2026-12-28' })
    const ctx = under(parent([sub]))
    expect(planOf(sub, ctx)).toMatchObject({ basis: 'current', due: '2026-12-28', expected: 25, unbaselined: true })
  })
})

describe('unbaselinedTasks', () => {
  it('names what was added since, and what the baseline has no finish date for', () => {
    const ctx = context('2026-01-04', [entry('a', '2026-01-01', '2026-01-10'), entry('b', '', ''), entry('p', '', '')])
    const tasks = [
      task('a'),
      task('b', { due: '2026-01-10' }),
      task('gone', { status: 'cancelled' }),
      task('p', { due: '2026-01-10', subtasks: [task('new', { due: '2026-01-10' })] })
    ]
    expect(unbaselinedTasks(tasks, ctx).map((t) => t.id)).toEqual(['b', 'new'])
  })
})

describe('judge', () => {
  const limits = resolveThresholds(DEFAULT_SETTINGS, [])

  it('changes state past 5 and past 10 points, not at them', () => {
    expect([-20, 0, 5, 5.01, 10, 10.01].map((lag) => judge(lag, null, limits))).toEqual([
      'on-track',
      'on-track',
      'on-track',
      'attention',
      'attention',
      'delayed'
    ])
    // Would round to 5 and to 10.
    expect(judge(5.4, null, limits)).toBe('attention')
    expect(judge(10.4, null, limits)).toBe('delayed')
    // 5 with the error that adding up fractions leaves.
    expect(judge(5.000000000000004, null, limits)).toBe('on-track')
  })

  it('ignores days until they are turned on, then takes the worse of the two', () => {
    expect(judge(0, 400, limits)).toBe('on-track')
    const days = { ...limits, attentionDays: 0, delayedDays: 5 }
    expect(judge(0, 0, days)).toBe('on-track')
    expect(judge(0, 1, days)).toBe('attention')
    expect(judge(0, 5, days)).toBe('attention')
    expect(judge(0, 6, days)).toBe('delayed')
    expect(judge(11, 1, days)).toBe('delayed')
    expect(judge(20, null, days)).toBe('delayed')
  })
})

describe('delayDays', () => {
  const baseline = [entry('a', '2026-01-01', '2026-01-10')]

  it('compares the finish as it stands with the baseline', () => {
    const at = (asOf: string, over: Partial<Task>) => delayDays(task('a', over), context(asOf, baseline))
    expect(at('2026-01-05', { due: '2026-01-10' })).toBe(0)
    expect(at('2026-01-05', { due: '2026-01-13' })).toBe(3)
    expect(at('2026-01-10', { due: '2026-01-10' })).toBe(0)
    expect(at('2026-01-12', { due: '2026-01-10' })).toBe(2)
    expect(at('2026-01-30', { due: '2026-01-10', status: 'done', completed: '2026-01-11' })).toBe(1)
    expect(at('2026-01-30', { due: '2026-01-10', status: 'done', completed: '2026-01-08' })).toBe(0)
    expect(delayDays(task('b'), context('2026-01-05', baseline))).toBeNull()
  })
})

describe('thresholds', () => {
  it('drops malformed values and reads both ways of turning days off', () => {
    expect(readThresholds({ attentionLag: -1, delayedLag: '10', attentionDays: 1.5, delayedDays: null })).toEqual({})
    expect(readThresholds({ attentionLag: 0, delayedLag: 7.5, attentionDays: 'off', delayedDays: false })).toEqual({
      attentionLag: 0,
      delayedLag: 7.5,
      attentionDays: false,
      delayedDays: false
    })
  })

  it('takes each one from the nearest layer setting it', () => {
    expect(
      resolveThresholds(DEFAULT_SETTINGS, [
        { attentionLag: 3, attentionDays: 2 },
        undefined,
        { attentionLag: 4 },
        { attentionDays: false }
      ])
    ).toEqual({ attentionLag: 4, delayedLag: 10, attentionDays: false, delayedDays: false })
  })
})
