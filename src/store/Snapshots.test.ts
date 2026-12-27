import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeFakeApp, type FakeAppLike, type FakeVault } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type Task,
  hydrateSnapshot,
  makeTask,
  weekOf,
  weeksUpTo,
  deviationText
} from '@dotpm/core'
import { weeklyReadings } from '../views/heatReadings'
import { setBaseline } from './Baselines'
import { ProjectStore } from './ProjectStore'
import { saveSnapshots, snapshotRoot, takeSnapshot } from './Snapshots'
import { type ProjectRef, VaultIndex } from './VaultIndex'

const expectDefined = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected value to be defined')
  return value
}

describe('weekly snapshots', () => {
  let fake: FakeAppLike
  let vault: FakeVault
  let settings: PMSettings
  let index: VaultIndex
  let store: ProjectStore

  const JAN = (day: number): string => `2026-01-${String(day).padStart(2, '0')}`
  const task = (id: string, over: Partial<Task> = {}): Task =>
    makeTask({ id, title: id, status: 'in-progress', start: JAN(1), due: JAN(10), ...over })
  const project = async (title: string, tasks: Task[], parent?: Project) => {
    const created = await store.createProject(title, 'Projects', { parentPath: parent?.filePath })
    for (const entry of tasks) await store.insertTask(created, entry)
    return created
  }
  const ref = (of: Project): ProjectRef => expectDefined(index.projectRef(of.filePath))
  const app = (): { app: App; index: VaultIndex } => ({ app: fake as unknown as App, index })
  const save = (of: Project, day: string) => saveSnapshots(app(), [takeSnapshot(index, ref(of), day)])
  const readings = (of: Project) =>
    [...weeklyReadings(index.snapshotsOf(ref(of)), of.id)].map(([week, { project: entry }]) => [
      week,
      entry.deviation === null ? null : deviationText(entry.deviation, entry),
      entry.state
    ])

  beforeEach(() => {
    const made = makeFakeApp({ liveMetadataCache: true })
    fake = made.app
    vault = made.vault
    settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(fake as unknown as App, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(fake as unknown as App, () => settings, index)
  })

  it('keeps what it saw when progress, dates, thresholds and weights change', async () => {
    const root = await project('Root', [])
    const p = await project(
      'P',
      [task('a', { progress: 32 }), task('gate', { type: 'milestone', keyMilestone: true })],
      root
    )
    await setBaseline({ ...app(), store }, root.filePath, { date: JAN(1) })
    const [saved] = await save(root, JAN(4))
    const before = vault.contentAt(saved.path)
    expect(saved.path).toBe('Projects/Root/_snapshots/Root 2026-01-04.md')
    expect(readings(p)).toEqual([['2025-12-29', '−8%', 'attention']])

    settings.delayedLag = 6
    settings.progressRollup = 'average'
    await store.updateTask(p, 'a', { progress: 90, due: JAN(30) })
    await setBaseline({ ...app(), store }, root.filePath, { date: JAN(5), reason: 'later' })
    expect(readings(p)).toEqual([['2025-12-29', '−8%', 'attention']])
    expect(vault.contentAt(saved.path)).toBe(before)
    index.build()
    expect(index.snapshotsOf(ref(p))[0]).toMatchObject({
      projects: [
        { id: root.id, parentId: '' },
        { id: p.id, parentId: root.id, actual: 32, expected: 40, delayedLag: 10, rollup: 'weight', baseline: 1 }
      ],
      milestones: [{ id: 'gate', projectId: p.id, planned: JAN(10), done: false }]
    })
  })

  it('adds a second one in the same week beside the first, and the week reads by the later', async () => {
    const p = await project('P', [task('a', { progress: 40 })])
    await setBaseline({ ...app(), store }, p.filePath, { date: JAN(1) })
    const [first] = await save(p, JAN(5))
    await store.updateTask(p, 'a', { progress: 60 })
    const [second] = await save(p, JAN(5))
    expect([first.path, second.path]).toEqual([
      'Projects/P/_snapshots/P 2026-01-05.md',
      'Projects/P/_snapshots/P 2026-01-05 2.md'
    ])
    expect(readings(p)).toEqual([['2026-01-05', '+10%', 'on-track']])
  })

  it('follows a renamed project and reads its tables without the plugin', async () => {
    const root = await project('Root', [])
    const p = await project('P | Q', [task('a')], root)
    const [saved] = await save(root, JAN(4))
    expect(vault.contentAt(saved.path)).toContain('| P \\| Q | 0% |')
    expect(snapshotRoot(index, ref(p)).id).toBe(root.id)
    await store.updateProject(root, { title: 'New' })
    expect(index.snapshotsOf(ref(root)).map((entry) => entry.path)).toEqual([
      'Projects/New/_snapshots/Root 2026-01-04.md'
    ])
  })

  it('takes back what it wrote when a later one fails', async () => {
    const [a, b] = [await project('A', []), await project('B', [])]
    const create = vault.create.bind(vault)
    vault.create = (path, content) =>
      path.includes('/B/_snapshots/') ? Promise.reject(new Error('disk full')) : create(path, content)
    const taken = [a, b].map((of) => takeSnapshot(index, ref(of), JAN(4)))
    await expect(saveSnapshots(app(), taken)).rejects.toThrow('disk full')
    expect(index.snapshotsOf(ref(a))).toEqual([])
  })

  it('reads damaged properties without failing, and refuses a note without a project or day', () => {
    expect(hydrateSnapshot({ date: JAN(1) }, 'x')).toBeNull()
    expect(hydrateSnapshot({ projectId: 'p', date: 'soon' }, 'x')).toBeNull()
    const odd = hydrateSnapshot(
      { projectId: 'p', date: JAN(1), projects: [null, { id: 'p', actual: 'x', state: 'y' }] },
      'x'
    )
    expect(odd?.projects).toMatchObject([{ id: 'p', title: 'p', actual: null, state: null, delayedLag: 10 }])
  })

  it('starts weeks on Monday', () => {
    expect([JAN(4), JAN(5), JAN(11)].map(weekOf)).toEqual(['2025-12-29', '2026-01-05', '2026-01-05'])
    expect(weeksUpTo(JAN(6), 3)).toEqual(['2025-12-22', '2025-12-29', '2026-01-05'])
  })
})
