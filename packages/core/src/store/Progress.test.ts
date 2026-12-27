import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_STATUSES, makeProject, makeTask, type StatusConfig, type Task } from '../types'
import {
  checkDue,
  tasksByDate,
  milestonesProgress,
  parseScale,
  progressChoices,
  progressSource,
  readProgressRules,
  scaleValues,
  setStatusCategory,
  statusCategory,
  taskProgress,
  tasksProgress,
  type ProgressContext
} from './Progress'
import { resolveProjectConfig } from './ProjectConfig'
import { hydrateProjectConfig, mapRawToTask } from './YamlHydrator'
import { buildTaskFrontmatter } from './YamlSerializer'

const ctx = (overrides: Partial<ProgressContext> = {}): ProgressContext => ({
  statuses: DEFAULT_STATUSES,
  progressRollup: 'weight',
  defaultTaskWeight: 1,
  progressScale: 10,
  progressCeiling: 90,
  progressMode: 'manual',
  checkEvery: 0,
  ...overrides
})
const task = (progress: number, overrides: Partial<Task> = {}): Task =>
  makeTask({ status: 'in-progress', progress, ...overrides })
const status = (overrides: Partial<StatusConfig>): StatusConfig => ({
  id: 'x',
  label: 'X',
  color: '#000000',
  icon: '',
  complete: false,
  ...overrides
})

describe('statusCategory', () => {
  it('reads the default palette without stored categories', () => {
    expect(DEFAULT_STATUSES.map(statusCategory)).toEqual([
      'not-started',
      'in-progress',
      'in-progress',
      'in-progress',
      'done',
      'cancelled'
    ])
  })

  it('ignores a category that contradicts the complete flag', () => {
    expect(statusCategory(status({ complete: true, category: 'in-progress' }))).toBe('done')
    expect(statusCategory(status({ complete: false, category: 'done' }))).toBe('in-progress')
  })

  it('keeps the complete flag in step', () => {
    const entry = status({})
    setStatusCategory(entry, 'cancelled')
    expect(entry).toMatchObject({ category: 'cancelled', complete: true })
    setStatusCategory(entry, 'not-started')
    expect(entry).toMatchObject({ category: 'not-started', complete: false })
  })
})

describe('taskProgress', () => {
  it('is 100 once done, whatever number is stored', () => {
    expect(taskProgress(task(30, { status: 'done' }), ctx())).toBe(100)
  })

  it('holds unfinished work under the ceiling, the task own ceiling first', () => {
    expect(taskProgress(task(100, { status: 'review' }), ctx())).toBe(90)
    expect(taskProgress(task(100, { progressCeiling: 70 }), ctx())).toBe(70)
    expect(taskProgress(task(100), ctx({ progressCeiling: 100 }))).toBe(100)
  })

  it('adds up subtasks instead of the parent own number', () => {
    const parent = task(80, { subtasks: [task(20), task(60, { progressWeight: 3 })] })
    expect(taskProgress(parent, ctx())).toBe(50)
    expect(progressSource(parent, ctx())).toBe('subtasks')
  })

  it('falls back to the parent own number when every subtask is cancelled', () => {
    const parent = task(80, { subtasks: [task(20, { status: 'cancelled' })] })
    expect(taskProgress(parent, ctx())).toBe(80)
    expect(progressSource(parent, ctx())).toBe('own')
  })
})

describe('tasksProgress', () => {
  it('weighs tasks and leaves out weight 0, cancelled work and milestones', () => {
    const tasks = [
      task(0, { status: 'done', progressWeight: 3 }),
      task(20),
      task(50, { progressWeight: 0 }),
      task(50, { status: 'cancelled' }),
      task(0, { type: 'milestone' })
    ]
    expect(tasksProgress(tasks, ctx())).toBe(80)
  })

  it('counts a milestone given a weight', () => {
    const milestone = task(0, { type: 'milestone', status: 'done', progressWeight: 1 })
    expect(tasksProgress([task(50), milestone], ctx())).toBe(75)
  })

  it('weighs by days when asked, both ends included', () => {
    const tasks = [
      task(80, { start: '2026-01-01', due: '2026-01-09' }),
      task(0, { start: '2026-01-10', due: '2026-01-10' })
    ]
    expect(tasksProgress(tasks, ctx({ progressRollup: 'duration' }))).toBe(72)
  })

  it('ignores weights in a plain average, except 0', () => {
    const tasks = [task(80, { progressWeight: 9 }), task(20), task(50, { progressWeight: 0 })]
    expect(tasksProgress(tasks, ctx({ progressRollup: 'average' }))).toBe(50)
  })

  it('keeps archived work that was finished, and drops the rest of the archive', () => {
    const tasks = [task(0), task(0, { status: 'done', archived: true }), task(0, { archived: true })]
    expect(tasksProgress(tasks, ctx())).toBe(50)
  })

  it('answers null when nothing counts, and leaves bare milestones to their own measure', () => {
    const milestones = [task(0, { type: 'milestone', status: 'done' }), task(0, { type: 'milestone' })]
    expect(tasksProgress([], ctx())).toBeNull()
    expect(tasksProgress(milestones, ctx())).toBeNull()
    expect(milestonesProgress(milestones, ctx())).toBe(50)
  })
})

describe('scales', () => {
  it('offers steps and levels, always with both ends', () => {
    expect(scaleValues(25)).toEqual([0, 25, 50, 75, 100])
    expect(scaleValues(30)).toEqual([0, 30, 60, 90, 100])
    expect(scaleValues([70, 30])).toEqual([0, 30, 70, 100])
  })

  it('stops at the ceiling, with the task own scale first', () => {
    expect(progressChoices(task(0), ctx())).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])
    expect(progressChoices(task(0, { progressScale: [30, 70] }), ctx())).toEqual([0, 30, 70])
  })

  it('reads typed text', () => {
    expect(parseScale('10')).toBe(10)
    expect(parseScale('0, 30，70、100')).toEqual([0, 30, 70, 100])
    for (const bad of ['', '0', 'abc', '10, x', '120', '10, 101']) expect(parseScale(bad)).toBeUndefined()
  })
})

describe('progress by date', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 0, 5, 12) }))
  afterEach(() => vi.useRealTimers())
  const dated = (overrides: Partial<Task> = {}): Task =>
    task(20, { start: '2026-01-01', due: '2026-01-10', progressMode: 'by-date', ...overrides })

  it('grows evenly over the days, whatever the status says', () => {
    expect(taskProgress(dated(), ctx())).toBe(50)
    expect(taskProgress(dated({ status: 'todo' }), ctx())).toBe(50)
    expect(taskProgress(dated({ start: '2026-01-06' }), ctx())).toBe(0)
    expect(progressSource(dated(), ctx())).toBe('by-date')
  })

  it('stops at the ceiling once due, and only the status finishes it', () => {
    const late = dated({ due: '2026-01-04' })
    expect(taskProgress(late, ctx())).toBe(90)
    expect(taskProgress({ ...late, status: 'done' }, ctx())).toBe(100)
  })

  it('stays by hand without both dates, for milestones, and where the task says so', () => {
    const byDate = ctx({ progressMode: 'by-date' })
    for (const own of [dated({ start: '' }), dated({ due: '' }), dated({ type: 'milestone' })]) {
      expect(progressSource(own, byDate)).toBe('own')
      expect(taskProgress(own, byDate)).toBe(20)
    }
    expect(taskProgress(dated({ progressMode: 'manual' }), byDate)).toBe(20)
    expect(taskProgress(dated({ progressMode: undefined }), byDate)).toBe(50)
  })

  it('counts the tasks a total takes from their dates, under parents too', () => {
    const tree = [task(10), dated(), dated({ status: 'done' }), task(0, { subtasks: [dated(), task(30)] })]
    expect(tasksByDate(tree, ctx())).toHaveLength(2)
  })
})

describe('checkDue', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 0, 20, 12) }))
  afterEach(() => vi.useRealTimers())
  const open = (overrides: Partial<Task> = {}): Task => task(20, { start: '2026-01-01', checkEvery: 7, ...overrides })

  it('asks only where a number of days is set', () => {
    expect(checkDue(open({ checkEvery: undefined }), ctx())).toBeNull()
    expect(checkDue(open({ checkEvery: undefined }), ctx({ checkEvery: 7 }))).toBe(19)
    expect(checkDue(open({ checkEvery: 0 }), ctx({ checkEvery: 7 }))).toBeNull()
  })

  it('counts from the last look, up to the day it is due', () => {
    expect(checkDue(open({ checkedOn: '2026-01-13' }), ctx())).toBe(7)
    expect(checkDue(open({ checkedOn: '2026-01-14' }), ctx())).toBeNull()
  })

  it('leaves alone what has not begun, is finished, or is not kept by hand', () => {
    for (const other of [
      open({ status: 'todo' }),
      open({ status: 'done' }),
      open({ type: 'milestone' }),
      open({ archived: true }),
      open({ due: '2026-02-01', progressMode: 'by-date' }),
      open({ subtasks: [task(10)] })
    ]) {
      expect(checkDue(other, ctx())).toBeNull()
    }
  })
})

describe('inheritance', () => {
  const settings = { ...DEFAULT_SETTINGS, defaultTaskWeight: 2 }

  it('takes each rule from the nearest level that sets it', () => {
    const project = { ...makeProject('P', 'P.md'), config: { progressCeiling: 80 } }
    const chain = [{ progressScale: 20, progressCeiling: 50 }, { progressScale: [0, 50, 100] }]
    expect(resolveProjectConfig(project, settings, [], chain)).toMatchObject({
      progressRollup: 'weight',
      defaultTaskWeight: 2,
      progressScale: [0, 50, 100],
      progressCeiling: 80
    })
    expect(resolveProjectConfig({ ...project, config: undefined }, settings, [], chain).progressCeiling).toBe(50)
  })

  it('takes palettes from the nearest project defining one', () => {
    const own = [status({ id: 'open' })]
    const resolved = resolveProjectConfig(makeProject('P', 'P.md'), settings, [], [{ statuses: own }, {}])
    expect(resolved.statuses).toEqual(own)
    expect(resolved.priorities).toEqual(settings.priorities)
  })
})

describe('notes', () => {
  it('drops malformed rules', () => {
    expect(
      readProgressRules({ progressRollup: 'x', defaultTaskWeight: -1, progressScale: 0, progressCeiling: 101 })
    ).toEqual({})
    expect(hydrateProjectConfig({ progressShares: { a: 60 }, progressScale: [100, 0, 50] })).toEqual({
      progressShares: { a: 60 },
      progressScale: [0, 50, 100]
    })
  })

  it('writes a task override only when there is one', () => {
    const refs = { link: () => '', task: () => null, dependency: () => null, source: () => null }
    const project = makeProject('P', 'P.md')
    const plain = buildTaskFrontmatter(task(10), project, null, refs)
    expect(Object.keys(plain).filter((key) => /^progress./.test(key))).toEqual([])
    const written = buildTaskFrontmatter(
      task(10, { progressWeight: 0, progressScale: [0, 50], progressCeiling: 60 }),
      project,
      null,
      refs
    )
    expect(mapRawToTask(written)).toMatchObject({ progressWeight: 0, progressScale: [0, 50], progressCeiling: 60 })
  })
})
