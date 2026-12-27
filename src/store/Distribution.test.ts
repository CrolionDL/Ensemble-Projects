import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeFakeApp, type FakeAppLike, type FakeVault } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type Task,
  findTaskById,
  makeTask,
  progressSource,
  shownProgress
} from '@dotpm/core'
import { applyCopyUpdate, copyUpdates, distributeTask } from './Distribution'
import { ProjectStore } from './ProjectStore'
import { VaultIndex } from './VaultIndex'

const found = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected value to be defined')
  return value
}

describe('handing tasks down', () => {
  let app: App
  let vault: FakeVault
  let index: VaultIndex
  let store: ProjectStore
  let top: Project
  let left: Project
  let right: Project
  let source: Task

  const project = (title: string, parent?: Project, teamMembers: string[] = []) =>
    store.createProject(title, 'Projects', { parentPath: parent?.filePath, teamMembers })
  const copyIn = (target: Project): Task => found(target.tasks.find((task) => task.distributedFrom === source.id))
  const progress = (of: Project): number | null => index.progressOf(found(index.projectRef(of.filePath)))
  const hand = (...targets: Project[]) =>
    distributeTask(
      { store, index },
      top,
      source,
      targets.map((target) => target.filePath)
    )

  beforeEach(async () => {
    const made = makeFakeApp({ liveMetadataCache: true })
    const fake: FakeAppLike = made.app
    vault = made.vault
    app = fake as unknown as App
    const settings: PMSettings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(fake as unknown as App, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(fake as unknown as App, () => settings, index)
    top = await project('Top')
    left = await project('Left', top, ['Ann', 'Bo'])
    right = await project('Right', top)
    source = makeTask({ id: 'src', title: 'Rules', description: 'Read them', start: '2026-01-05', due: '2026-01-09' })
    source.assignees = ['Boss']
    await store.insertTask(top, source)
  })

  it('writes one task into each project, for its own members', async () => {
    await expect(hand(left, right)).resolves.toEqual([])
    expect(copyIn(left)).toMatchObject({
      title: 'Rules',
      description: 'Read them',
      status: 'todo',
      start: '2026-01-05',
      due: '2026-01-09',
      assignees: ['Ann', 'Bo']
    })
    expect(copyIn(right).assignees).toEqual([])
    expect(vault.contentAt(found(copyIn(left).filePath))).toMatch(/distributedFrom: .*Rules/i)
    expect(index.copiesOf('src')).toHaveLength(2)
    expect(source.assignees).toEqual(['Boss'])
    // A second time changes nothing.
    await hand(left)
    expect(left.tasks).toHaveLength(1)
  })

  it('gives it to the owners a project names, and leaves the source with its own', async () => {
    await store.updateProject(left, { owners: ['Cy'] })
    await hand(left)
    expect(copyIn(left).assignees).toEqual(['Cy'])
    expect(source.assignees).toEqual(['Boss'])
    const [update] = await copyUpdates({ store, index }, source)
    expect(update.changes).toEqual({})
  })

  it('keeps links to the source from the sub-projects on the source', async () => {
    const waiting = makeTask({ title: 'Waiting', dependencies: ['src'] })
    await store.insertTask(left, waiting)
    await hand(left, right)
    expect(index.task(waiting.id)?.dependencies).toEqual(['src'])
    expect(index.task(copyIn(left).id)?.distributedFrom).toBe('src')
    // As read back from the notes.
    const fresh = new ProjectStore(app, () => ({ ...DEFAULT_SETTINGS }), index)
    const reread = found(await fresh.loadProjectByPath(left.filePath))
    expect(found(findTaskById(reread, waiting.id)).dependencies).toEqual(['src'])
    expect(found(findTaskById(reread, copyIn(left).id)).distributedFrom).toBe('src')
  })

  it('reports a project that has a task of that name already', async () => {
    await store.insertTask(left, makeTask({ title: 'Rules' }))
    const refused = await hand(left, right)
    expect(refused.map(({ title }) => title)).toEqual(['Left'])
    expect(index.copiesOf('src')).toHaveLength(1)
  })

  it('adds up their progress, and counts the work once', async () => {
    await store.insertTask(top, makeTask({ title: 'Own', progress: 0, status: 'in-progress' }))
    await hand(left, right)
    await store.updateTask(left, copyIn(left).id, { status: 'done' })
    await store.updateTask(right, copyIn(right).id, { status: 'in-progress', progress: 40 })
    expect(index.copiesSummary('src')).toMatchObject({ done: 1, total: 2, percent: 70 })
    expect(progressSource(source, store.configFor(top))).toBe('copies')
    expect(shownProgress(source, store.configFor(top))).toBe(70)
    // Left 100, Right 40 and the parent's other task 0, a third each.
    expect(progress(top)).toBeCloseTo(140 / 3)
    await store.updateTask(right, copyIn(right).id, { status: 'done' })
    // Its own status still says whether it is done.
    expect(source.status).toBe('todo')
    expect(shownProgress(source, store.configFor(top))).toBe(store.configFor(top).progressCeiling)
  })

  it('counts a task by its own progress again once its copies are cancelled or moved away', async () => {
    await hand(left)
    await store.updateTask(top, 'src', { progress: 30, status: 'in-progress' })
    expect(shownProgress(source, store.configFor(top))).toBe(0)
    await store.updateTask(left, copyIn(left).id, { status: 'cancelled' })
    expect(shownProgress(source, store.configFor(top))).toBe(30)
    await store.updateTask(left, copyIn(left).id, { status: 'todo' })
    const elsewhere = await project('Elsewhere')
    await store.moveTaskToProject(left, elsewhere, copyIn(left).id)
    expect(index.copiesOf('src')).toHaveLength(1)
    expect(index.copiesSummary('src')).toBeNull()
  })

  it('changes only what differs, and leaves the work done alone', async () => {
    await hand(left, right)
    await store.updateTask(left, copyIn(left).id, { progress: 50, status: 'in-progress' })
    await store.updateTask(top, 'src', { due: '2026-01-20' })
    const updates = await copyUpdates({ store, index }, source)
    expect(updates.map(({ changes }) => changes)).toEqual([{ due: '2026-01-20' }, { due: '2026-01-20' }])
    await expect(applyCopyUpdate(store, updates[0])).resolves.toBe(true)
    expect(copyIn(left)).toMatchObject({ due: '2026-01-20', progress: 50, status: 'in-progress' })
    expect((await copyUpdates({ store, index }, source))[0].changes).toEqual({})

    await store.insertTask(right, makeTask({ title: 'New name' }))
    await store.updateTask(top, 'src', { title: 'New name' })
    const renamed = found((await copyUpdates({ store, index }, source)).find((entry) => entry.project === right))
    await expect(applyCopyUpdate(store, renamed)).resolves.toBe(false)
    expect(copyIn(right).title).toBe('Rules')
  })

  it('keeps the tasks and drops the link when the source is deleted', async () => {
    await hand(left, right)
    const { id, filePath } = copyIn(left)
    await store.deleteTask(top, 'src')
    expect(findTaskById(left, id)?.distributedFrom).toBeUndefined()
    expect(vault.contentAt(found(filePath))).not.toContain('distributedFrom')
    expect(right.tasks).toHaveLength(1)
  })

  it('does not carry the link over to a duplicate', async () => {
    await hand(left)
    const copy = found(await store.duplicateTask(left, copyIn(left).id, false))
    expect(copy.distributedFrom).toBeUndefined()
    expect(index.copiesOf('src')).toHaveLength(1)
  })
})
