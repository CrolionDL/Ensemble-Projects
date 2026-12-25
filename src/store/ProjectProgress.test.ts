import type { App } from 'obsidian'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeFakeApp, type FakeVault } from '#test/fakeVault'
import { DEFAULT_SETTINGS, type PMSettings, today } from '@dotpm/core'
import { VaultIndex } from './VaultIndex'

describe('VaultIndex.progressOf', () => {
  let vault: FakeVault
  let settings: PMSettings
  let index: VaultIndex

  const project = (name: string, extra = '') =>
    vault.create(`${name}/${name}.md`, `---\npm-project: true\nid: ${name}\ntitle: ${name}\n${extra}---\n`)
  const task = (owner: string, id: string, progress: number, extra = '', status = 'in-progress') =>
    vault.create(
      `${owner}/_tasks/${id}.md`,
      `---\npm-task: true\nid: ${id}\nprojectId: ${owner}\ntitle: ${id}\nstatus: ${status}\nprogress: ${progress}\n${extra}---\n`
    )
  const progress = (name: string): number | null => {
    const ref = index.projectRef(`${name}/${name}.md`)
    if (!ref) throw new Error(`no project ${name}`)
    return index.progressOf(ref)
  }
  const UNDER_ROOT = 'parent: "[[Root/Root]]"\n'

  beforeEach(() => {
    const fake = makeFakeApp({ liveMetadataCache: true })
    vault = fake.vault
    settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(fake.app as unknown as App, () => settings)
  })

  it('adds up sub-projects by the shares the parent gives them, not by how many tasks they hold', async () => {
    await project('Root', 'config:\n  progressShares:\n    A: 75\n    B: 25\n')
    await project('A', UNDER_ROOT)
    await project('B', UNDER_ROOT)
    await task('A', 'a1', 80)
    await task('B', 'b1', 20)
    await task('B', 'b2', 20)
    await task('B', 'b3', 20)
    index.build()
    expect(progress('Root')).toBe(65)

    settings.progressRollup = 'average'
    expect(progress('Root')).toBe(50)
  })

  it('lists the unfinished tasks due soon across projects, late ones first', async () => {
    const inDays = (days: number): string => today().add({ days }).toString()
    await project('Root')
    await project('A', UNDER_ROOT)
    await task('Root', 'later', 0, `due: "${inDays(5)}"\n`)
    await task('A', 'late', 0, `due: "${inDays(-3)}"\n`)
    await task('A', 'far', 0, `due: "${inDays(60)}"\n`)
    await task('A', 'undated', 0)
    await task('A', 'finished', 100, `due: "${inDays(-3)}"\n`, 'done')
    index.build()
    expect(index.openTasksDue(index.projectRefs(), 14).map(({ task: ref }) => ref.id)).toEqual(['late', 'later'])
  })

  it('counts the tasks a parent holds itself as one part, and leaves its milestones out', async () => {
    await project('Root')
    await project('A', UNDER_ROOT)
    await task('A', 'a1', 80)
    await task('Root', 'm1', 0, 'type: milestone\n', 'todo')
    index.build()
    expect(progress('Root')).toBe(80)

    await task('Root', 'r1', 20)
    await task('Root', 'r2', 40)
    index.build()
    expect(progress('Root')).toBe(55)
    const ref = index.projectRef('Root/Root.md')
    expect(ref && index.progressParts(ref).map((part) => [part.id, part.value])).toEqual([
      ['A', 80],
      ['Root', 30]
    ])
  })

  it('counts an empty sub-project as not started, and a cancelled one or one with no share not at all', async () => {
    await project('Root', 'config:\n  progressShares:\n    A: 50\n    Dropped: 50\n    Zero: 0\n')
    await project('A', UNDER_ROOT)
    await task('A', 'a1', 80)
    await project('Dropped', UNDER_ROOT)
    await task('Dropped', 'd1', 10, '', 'cancelled')
    await project('Zero', UNDER_ROOT)
    await task('Zero', 'z1', 10)
    index.build()
    expect(progress('Dropped')).toBeNull()
    expect(progress('Root')).toBe(80)

    // Added after the split: weighs the average of the known shares, 33.3 against 50.
    await project('Empty', UNDER_ROOT)
    index.build()
    expect(progress('Root')).toBeCloseTo(48)
  })

  it('adds up what a milestone depends on, across projects and by weight', async () => {
    await project('A')
    await project('B', 'config:\n  defaultTaskWeight: 3\n')
    await task('A', 'a1', 0, '', 'done')
    await task('B', 'b1', 40)
    await task('B', 'gone', 0, '', 'cancelled')
    index.build()
    const summary = index.predecessorSummary(['a1', 'b1', 'b1', 'gone', 'missing'])
    // (100 x 1 + 40 x 3) / 4
    expect(summary).toMatchObject({ done: 1, total: 2, percent: 55 })
    expect(summary?.open.map((entry) => entry.id)).toEqual(['b1'])
    expect(index.predecessorSummary(['a1'])).toMatchObject({ done: 1, total: 1, percent: 100, open: [] })
    expect(index.predecessorSummary(['gone', 'missing'])).toBeNull()
  })

  it('never calls a set of predecessors complete while one is open', async () => {
    await project('A', 'config:\n  progressCeiling: 100\n')
    await task('A', 'a1', 100)
    await task('A', 'zero', 50, 'progressWeight: 0\n')
    index.build()
    expect(index.predecessorSummary(['a1'])).toMatchObject({ done: 0, percent: 99 })
    expect(index.predecessorSummary(['zero'])).toMatchObject({ done: 0, percent: 50 })
  })

  it('lists the tasks that carry weight, with what each carries', async () => {
    await project('A', 'config:\n  defaultTaskWeight: 2\n')
    await task('A', 'a1', 80)
    await task('A', 'a2', 20, 'progressWeight: 3\n')
    await task('A', 'out', 50, 'progressWeight: 0\n')
    await task('A', 'gone', 50, '', 'cancelled')
    await task('A', 'm1', 0, 'type: milestone\n')
    index.build()
    const ref = index.projectRef('A/A.md')
    expect(ref && index.weightedTasks(ref).map((entry) => [entry.id, entry.value, entry.weight])).toEqual([
      ['a1', 80, 2],
      ['a2', 20, 3]
    ])
  })

  it('weighs sub-projects by the days they span when asked', async () => {
    await project('Root', 'config:\n  progressRollup: duration\n')
    await project('A', UNDER_ROOT)
    await project('B', UNDER_ROOT)
    await task('A', 'a1', 80, 'start: "2026-01-01"\ndue: "2026-01-10"\n')
    await task('A', 'a2', 80, 'start: "2026-01-11"\ndue: "2026-01-30"\n')
    await task('B', 'b1', 40, 'start: "2026-01-01"\ndue: "2026-01-10"\n')
    index.build()
    expect(progress('Root')).toBe(70)
  })

  it('inherits rules and palettes down the chain, nearest first', async () => {
    const palette = '  statuses:\n    - id: shipped\n      complete: true\n'
    await project('Root', `config:\n  progressCeiling: 60\n${palette}`)
    await project('A', UNDER_ROOT)
    await project('B', `${UNDER_ROOT}config:\n  progressCeiling: 80\n`)
    await task('A', 'a1', 100)
    await task('B', 'b1', 100)
    await task('B', 'b2', 0, '', 'shipped')
    index.build()
    expect(progress('A')).toBe(60)
    expect(progress('B')).toBe(90)
  })

  it('adds up subtasks into their parent task', async () => {
    await project('Root')
    await task('Root', 't1', 0)
    await task('Root', 't2', 80)
    await task('Root', 's1', 40, 'parentId: t1\n')
    await task('Root', 's2', 60, 'parentId: t1\n')
    index.build()
    expect(progress('Root')).toBe(65)
  })

  it('keeps cancelled tasks out of the totals', async () => {
    await project('Root')
    await task('Root', 't1', 0, '', 'done')
    await task('Root', 't2', 0, 'due: "2020-01-01"\n', 'cancelled')
    index.build()
    const ref = index.projectRef('Root/Root.md')
    expect(ref && index.rollupSummary(ref)).toMatchObject({
      total: 1,
      done: 1,
      cancelled: 1,
      overdue: 0,
      progress: 100
    })
  })
})
