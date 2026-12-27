import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeFakeApp, type FakeAppLike, type FakeVault } from '#test/fakeVault'
import { DEFAULT_SETTINGS, type PMSettings, type Project, type Task, makeTask } from '@dotpm/core'
import {
  BaselineChangedError,
  BaselineReasonRequiredError,
  draftBaselines,
  draftSignature,
  setBaseline
} from './Baselines'
import { ProjectStore } from './ProjectStore'
import { type ProjectPlan, type ProjectRef, VaultIndex } from './VaultIndex'

const expectDefined = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected value to be defined')
  return value
}

describe('plans', () => {
  let fake: FakeAppLike
  let vault: FakeVault
  let settings: PMSettings
  let index: VaultIndex
  let store: ProjectStore

  const JAN = (day: number): string => `2026-01-${String(day).padStart(2, '0')}`
  const task = (id: string, over: Partial<Task> = {}): Task =>
    makeTask({ id, title: id, status: 'in-progress', start: JAN(1), due: JAN(10), ...over })

  const project = async (title: string, tasks: Task[], parent?: Project, config?: Project['config']) => {
    const created = await store.createProject(title, 'Projects', { parentPath: parent?.filePath, config })
    for (const entry of tasks) await store.insertTask(created, entry)
    return created
  }
  const ref = (of: Project): ProjectRef => expectDefined(index.projectRef(of.filePath))
  const plan = (of: Project, asOf: string): ProjectPlan => index.planOf(ref(of), asOf)
  const baseline = (of: Project, reason?: string) =>
    setBaseline({ app: fake as unknown as App, index, store }, of.filePath, { reason, date: JAN(1) })
  const ids = (tasks: { id: string }[]): string[] => tasks.map((entry) => entry.id)

  beforeEach(() => {
    const made = makeFakeApp({ liveMetadataCache: true })
    fake = made.app
    vault = made.vault
    settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(fake as unknown as App, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(fake as unknown as App, () => settings, index)
  })

  it('matches the worked example: 50% expected, 40% done, attention', async () => {
    const p = await project('订单', [
      task('接口定义', { progress: 80 }),
      task('详细设计', { start: JAN(11), due: JAN(20) })
    ])
    await baseline(p)
    expect(plan(p, JAN(10))).toMatchObject({ expected: 50, actual: 40, deviation: -10, state: 'attention' })
    expect(plan(p, JAN(11))).toMatchObject({ expected: 55, state: 'delayed' })
  })

  it('holds subtasks without dates to the task above them, in the bar as in the figures', async () => {
    const p = await project('P', [task('a', { subtasks: [task('s', { start: '', due: '' })] })])
    await baseline(p)
    const held = { expected: 40, actual: 0, state: 'delayed', undated: [], unbaselined: [] }
    expect(plan(p, JAN(4))).toMatchObject(held)
    expect(index.undatedOf(ref(p))).toEqual([])
    expect(index.taskPlans(ref(p), JAN(4)).get('s')).toMatchObject({ basis: 'baseline', due: JAN(10), expected: 40 })
    expect(index.spanOf(ref(p), JAN(4))).toEqual({ start: JAN(1), finish: JAN(10), forecast: JAN(10) })
    expect(index.spanOf(ref(p), JAN(12))).toMatchObject({ finish: JAN(10), forecast: JAN(12) })
  })

  it('goes by the days set for a project, and tells how far its work runs over', async () => {
    const parent = await project('总', [])
    const p = await project('P', [task('a')], parent)
    await store.updateProject(p, { start: JAN(2), due: JAN(7) })
    expect(index.spanOf(ref(p), JAN(1))).toEqual({
      start: JAN(2),
      finish: JAN(7),
      forecast: JAN(10),
      own: true,
      overrun: 3
    })
    // The project above covers it, and has no days of its own to run past.
    expect(index.spanOf(ref(parent), JAN(1))).toEqual({ start: JAN(2), finish: JAN(7), forecast: JAN(10) })
    await store.updateProject(p, { start: '', due: JAN(20) })
    expect(index.spanOf(ref(p), JAN(1))).toEqual({ start: JAN(1), finish: JAN(20), forecast: JAN(10), own: true })
    await store.updateProject(p, { due: '' })
    expect(index.spanOf(ref(p), JAN(1))).toEqual({ start: JAN(1), finish: JAN(10), forecast: JAN(10) })
    expect(vault.contentAt(p.filePath)).not.toContain('due:')
  })

  it('shows the days of a project that holds no tasks yet', async () => {
    const p = await project('P', [])
    expect(index.spanOf(ref(p))).toBeNull()
    await store.updateProject(p, { start: JAN(1), due: JAN(31) })
    expect(index.spanOf(ref(p))).toMatchObject({ start: JAN(1), finish: JAN(31), forecast: JAN(31) })
  })

  it('does not judge a project without a baseline', async () => {
    const p = await project('P', [task('a', { progress: 20 })])
    expect(plan(p, JAN(10))).toMatchObject({ baseline: null, actual: 20, expected: null, state: 'no-baseline' })
    expect(index.taskPlans(ref(p), JAN(10)).get('a')).toMatchObject({ expected: null, state: 'no-baseline' })
  })

  it('keeps the plan and its note as they were when tasks are rescheduled', async () => {
    const p = await project('P', [task('a')])
    const [set] = await baseline(p)
    const note = vault.contentAt(set.path)
    await store.updateTask(p, 'a', { start: JAN(20), due: JAN(30) })
    expect(plan(p, JAN(4)).expected).toBe(40)
    expect(vault.contentAt(set.path)).toBe(note)
    expect(vault.modifyCount.get(set.path)).toBeUndefined()
  })

  it('adds a version when set anew, with a reason, and keeps the old one', async () => {
    const p = await project('P', [task('a')])
    const [first] = await baseline(p)
    const note = vault.contentAt(first.path)
    await store.updateTask(p, 'a', { due: JAN(20) })
    await expect(baseline(p, '  ')).rejects.toThrow(BaselineReasonRequiredError)
    expect(index.baselinesOf(ref(p))).toHaveLength(1)

    await baseline(p, '客户推迟')
    expect(index.baselinesOf(ref(p)).map((b) => [b.version, b.reason, b.tasks[0].due])).toEqual([
      [1, '', JAN(10)],
      [2, '客户推迟', JAN(20)]
    ])
    expect(plan(p, JAN(4)).expected).toBe(20)
    expect(vault.contentAt(first.path)).toBe(note)
  })

  it('writes nothing once the dates are no longer those agreed to', async () => {
    const p = await project('P', [task('a'), task('b')])
    await baseline(p)
    const source = { app: fake as unknown as App, index, store }
    const shown = draftSignature(await draftBaselines(source, p.filePath))
    await store.updateTask(p, 'a', { due: JAN(25) })
    vault.resetCounts()
    const set = (confirmed: string) => setBaseline(source, p.filePath, { reason: '改期', date: JAN(9), confirmed })
    await expect(set(shown)).rejects.toThrow(BaselineChangedError)
    expect(vault.createCount.size).toBe(0)
    expect(index.baselinesOf(ref(p))).toHaveLength(1)
    const [made] = await set(draftSignature(await draftBaselines(source, p.filePath)))
    expect(made).toMatchObject({ version: 2, reason: '改期' })
    expect(made.tasks.find(({ id }) => id === 'a')?.due).toBe(JAN(25))
    expect(index.baselinesOf(ref(p))).toHaveLength(2)
  })

  it('counts work added since by its current dates and names it', async () => {
    const p = await project('P', [task('a')])
    await baseline(p)
    await store.insertTask(p, task('new', { start: JAN(1), due: JAN(5) }))
    expect(plan(p, JAN(4))).toMatchObject({ expected: 60 })
    expect(ids(plan(p, JAN(4)).unbaselined)).toEqual(['new'])
    expect(index.taskPlans(ref(p), JAN(4)).get('new')).toMatchObject({ basis: 'current', unbaselined: true })
    expect(index.taskPlans(ref(p), JAN(4)).get('a')).toMatchObject({ basis: 'baseline', unbaselined: false })

    await baseline(p, '新增任务')
    expect(plan(p, JAN(4)).unbaselined).toEqual([])
  })

  it('covers sub-projects from the parent, lets one be set anew alone, and adds up by the shares', async () => {
    const root = await project('Root', [])
    const a = await project('A', [task('a', { progress: 40 })], root)
    const b = await project('B', [task('b', { start: JAN(11), due: JAN(20) })], root)
    await store.updateProject(root, { config: { progressShares: { [a.id]: 75, [b.id]: 25 } } })
    expect(await baseline(root)).toHaveLength(3)
    expect(plan(root, JAN(4))).toMatchObject({ expected: 30, actual: 30, state: 'on-track' })

    await store.updateTask(b, 'b', { start: JAN(1), due: JAN(5) })
    await baseline(b, '提前')
    expect([root, a, b].map((p) => index.currentBaseline(ref(p))?.version)).toEqual([1, 1, 2])
    expect(plan(root, JAN(4))).toMatchObject({ expected: 50, state: 'delayed' })

    // Added after the baseline: no state of its own, but part of the parent's.
    const c = await project('C', [task('c')], root)
    expect(plan(c, JAN(4)).state).toBe('no-baseline')
    expect(ids(plan(root, JAN(4)).unbaselined)).toEqual(['c'])
  })

  it('finds the baselines of a project that was renamed or moved', async () => {
    const p = await project('P', [task('a')])
    await baseline(p)
    await store.updateProject(p, { title: '新名' })
    expect(p.filePath).toBe('Projects/新名/新名.md')
    expect(index.currentBaseline(ref(p))?.path).toBe('Projects/新名/_baselines/P v1 2026-01-01.md')

    await fake.fileManager.renameFile(expectDefined(vault.getAbstractFileByPath('Projects/新名')), 'Elsewhere/新名')
    const moved = expectDefined(index.projectRef('Elsewhere/新名/新名.md'))
    expect(index.planOf(moved, JAN(4))).toMatchObject({ expected: 40, baseline: { version: 1 } })
    // A rebuild from the notes alone gives the same answer.
    index.build()
    expect(index.planOf(moved, JAN(4)).expected).toBe(40)
  })

  it('counts a baseline once when its folder was copied', async () => {
    const p = await project('P', [task('a')])
    const [set] = await baseline(p)
    await vault.create('Copy/_baselines/P v1.md', expectDefined(vault.contentAt(set.path)))
    expect(index.baselinesOf(ref(p)).map((b) => b.path)).toEqual([set.path])
  })

  it('takes back what it wrote when one of the notes cannot be written', async () => {
    const root = await project('Root', [])
    await project('A', [], root)
    const create = vault.create.bind(vault)
    vault.create = (path, content) =>
      path.includes('/A/_baselines/') ? Promise.reject(new Error('disk full')) : create(path, content)
    await expect(baseline(root)).rejects.toThrow('disk full')
    expect(index.currentBaseline(ref(root))).toBeNull()
  })

  it('inherits thresholds from task to project to parent to global, and goes back to inheriting', async () => {
    const root = await project('Root', [])
    const p = await project('P', [task('a', { progress: 20 })], root)
    await baseline(root)
    // 40 expected, 20 done.
    const states = () => [plan(p, JAN(4)).state, index.taskPlans(ref(p), JAN(4)).get('a')?.state]
    const source = () => index.thresholdSource(ref(p), 'delayedLag')?.title ?? null
    expect([states(), source()]).toEqual([['delayed', 'delayed'], null])
    settings.delayedLag = 20
    expect([states(), source()]).toEqual([['attention', 'attention'], null])
    await store.updateProject(root, { config: { delayedLag: 15 } })
    expect([states(), source()]).toEqual([['delayed', 'delayed'], 'Root'])
    await store.updateProject(p, { config: { delayedLag: 25 } })
    expect([states(), source()]).toEqual([['attention', 'attention'], 'P'])
    await store.updateTask(p, 'a', { attentionLag: 20 })
    expect(states()).toEqual(['attention', 'on-track'])

    await store.updateTask(p, 'a', { attentionLag: undefined })
    expect(states()).toEqual(['attention', 'attention'])
    await store.updateProject(p, { config: {} })
    expect([states(), source()]).toEqual([['delayed', 'delayed'], 'Root'])
    await store.updateProject(root, { config: undefined })
    expect([states(), source()]).toEqual([['attention', 'attention'], null])
  })

  it('judges a task by days as well once they are turned on', async () => {
    const p = await project('P', [task('a', { due: JAN(10), progress: 40 })])
    await baseline(p)
    await store.updateTask(p, 'a', { due: JAN(13) })
    const state = () => index.taskPlans(ref(p), JAN(4)).get('a')
    expect(state()).toMatchObject({ delayDays: 3, state: 'on-track' })
    settings.attentionDays = 2
    expect(state()?.state).toBe('attention')
    expect(plan(p, JAN(4)).state).toBe('on-track')
    await store.updateTask(p, 'a', { attentionDays: false })
    expect(state()?.state).toBe('on-track')
  })

  it('puts a project under attention for a late key milestone, and for no other', async () => {
    const root = await project('Root', [])
    const review = task('m', { type: 'milestone', start: '', due: JAN(20), status: 'todo' })
    const p = await project('P', [task('a', { progress: 40 }), review], root)
    await baseline(root)
    await store.updateTask(p, 'm', { due: JAN(22) })
    expect(plan(p, JAN(4))).toMatchObject({ state: 'on-track', keyMilestones: [] })

    await store.updateTask(p, 'm', { keyMilestone: true })
    expect(plan(p, JAN(4))).toMatchObject({ state: 'attention', lagState: 'on-track' })
    expect(plan(root, JAN(4)).state).toBe('attention')
    expect(plan(p, JAN(4)).keyMilestones).toMatchObject([{ planned: JAN(20), forecast: JAN(22), delayDays: 2 }])

    await store.updateTask(p, 'm', { due: JAN(20) })
    expect(plan(p, JAN(4)).state).toBe('on-track')
    await store.updateTask(p, 'm', { due: JAN(22) })
    await store.updateTask(p, 'a', { progress: 0 })
    expect(plan(p, JAN(4)).state).toBe('delayed')
  })

  it('does not judge a project whose work has no dates or does not count', async () => {
    const root = await project('Root', [])
    const p = await project('P', [task('a', { start: '', due: '', progress: 30 })], root)
    const q = await project('Q', [task('b', { status: 'cancelled' })])
    await baseline(root)
    expect(plan(root, JAN(4)).state).toBeNull()
    await baseline(q)
    expect(plan(p, JAN(4))).toMatchObject({ deviation: 0, state: null, undated: [{ id: 'a' }] })
    expect(plan(q, JAN(4))).toMatchObject({ actual: null, expected: null, state: null })
  })

  it('writes the key milestone mark and thresholds to the note, and keeps them', async () => {
    const p = await project('P', [task('m', { type: 'milestone', keyMilestone: true, delayedDays: false })])
    await store.updateProject(p, { config: { attentionLag: 3, attentionDays: false } })
    await store.updateTask(p, 'm', { description: 'text' })
    const fresh = expectDefined(
      await new ProjectStore(fake as unknown as App, () => settings, index).loadProjectByPath(p.filePath)
    )
    expect(fresh.config).toEqual({ attentionLag: 3, attentionDays: false })
    expect(fresh.tasks[0]).toMatchObject({ keyMilestone: true, delayedDays: false })
    expect(index.task('m')).toMatchObject({ keyMilestone: true, delayedDays: false })

    await store.updateTask(p, 'm', { keyMilestone: undefined })
    expect(vault.contentAt(expectDefined(p.tasks[0].filePath))).not.toContain('keyMilestone')
    expect(index.task('m')?.keyMilestone).toBeUndefined()
  })
})
