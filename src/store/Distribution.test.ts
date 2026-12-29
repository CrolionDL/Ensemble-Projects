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
import { type FollowReport, applyCopyUpdate, copyUpdates, distributeTask } from './Distribution'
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
  let settings: PMSettings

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
    settings = { ...DEFAULT_SETTINGS }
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
    // By hand, that is: the button is for what doesn't follow by itself.
    settings.followSource = false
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

  describe('after an edit of the source', () => {
    let reports: FollowReport[]
    const reread = async (of: Project): Promise<Project> =>
      found(await new ProjectStore(app, () => ({ ...DEFAULT_SETTINGS }), index).loadProjectByPath(found(of.filePath)))

    beforeEach(async () => {
      await hand(left, right)
      reports = []
      store.onCopiesFollowed((report) => reports.push(report))
    })

    it('takes the new name and dates into every sub-project, notes included', async () => {
      await store.updateTask(top, 'src', { title: 'Rules 2', due: '2026-01-20', priority: 'high' })
      for (const target of [left, right]) {
        const copy = found((await reread(target)).tasks.find((task) => task.distributedFrom === 'src'))
        expect(copy).toMatchObject({ title: 'Rules 2', due: '2026-01-20', priority: 'high', status: 'todo' })
      }
      expect(copyIn(left).assignees).toEqual(['Ann', 'Bo'])
      expect(reports).toEqual([{ updated: 2, kept: 0, refused: [], failed: [] }])
    })

    it('leaves what a sub-project changed itself, and says so', async () => {
      await store.updateTask(left, copyIn(left).id, { due: '2026-01-07' })
      await store.updateTask(top, 'src', { due: '2026-01-20', title: 'Rules 2' })
      expect(copyIn(left)).toMatchObject({ due: '2026-01-07', title: 'Rules 2' })
      expect(copyIn(right).due).toBe('2026-01-20')
      expect(reports).toEqual([{ updated: 2, kept: 1, refused: [], failed: [] }])
    })

    it('does not move one date past another the sub-project set', async () => {
      await store.updateTask(left, copyIn(left).id, { due: '2026-01-07' })
      await store.updateTask(top, 'src', { start: '2026-01-12', due: '2026-01-20' })
      expect(copyIn(left)).toMatchObject({ start: '2026-01-05', due: '2026-01-07' })
      expect(reports[0]).toMatchObject({ updated: 1, kept: 1 })
    })

    it('follows a description, and keeps one written in the sub-project', async () => {
      await store.loadTaskBody(copyIn(left))
      await store.updateTask(left, copyIn(left).id, { description: 'Ours' })
      await store.updateTask(top, 'src', { description: 'Read them twice' })
      expect(copyIn(left).description).toBe('Ours')
      expect(vault.contentAt(found(copyIn(right).filePath))).toContain('Read them twice')
    })

    it('only renames one that is done or put away', async () => {
      await store.updateTask(left, copyIn(left).id, { status: 'done' })
      await store.archiveTask(right, copyIn(right).id)
      await store.updateTask(top, 'src', { title: 'Rules 2', due: '2026-01-20' })
      expect(copyIn(left)).toMatchObject({ title: 'Rules 2', due: '2026-01-09' })
      expect(copyIn(right)).toMatchObject({ title: 'Rules 2', due: '2026-01-09' })
      expect(reports[0].kept).toBe(0)
    })

    it('keeps the dates when the source loses its own', async () => {
      await store.updateTask(top, 'src', { start: '', due: '' })
      expect(copyIn(left)).toMatchObject({ start: '2026-01-05', due: '2026-01-09' })
      expect(reports).toEqual([])
    })

    it('takes the dates and not the name where that is taken', async () => {
      await store.insertTask(right, makeTask({ title: 'Rules 2' }))
      await store.updateTask(top, 'src', { title: 'Rules 2', due: '2026-01-20' })
      expect(copyIn(right)).toMatchObject({ title: 'Rules', due: '2026-01-20' })
      expect(reports).toEqual([{ updated: 2, kept: 0, refused: ['Right'], failed: [] }])
    })

    it('goes on to tasks handed down further, and never back up', async () => {
      const below = await project('Below', left)
      await distributeTask({ store, index }, left, copyIn(left), [below.filePath])
      const last = found(below.tasks[0])
      await store.updateTask(top, 'src', { due: '2026-01-20' })
      expect(last.due).toBe('2026-01-20')
      await store.updateTask(left, copyIn(left).id, { due: '2026-01-15' })
      expect(last.due).toBe('2026-01-15')
      expect(source.due).toBe('2026-01-20')
    })

    it('follows edits in bulk and of a subtask saved with its parent', async () => {
      const child = makeTask({ title: 'Child', due: '2026-01-08' })
      await store.insertTask(top, child, 'src')
      await distributeTask({ store, index }, top, child, [left.filePath])
      const copy = found(left.tasks.find((task) => task.distributedFrom === child.id))
      await store.updateTasks(top, ['src'], () => ({ due: '2026-01-21' }))
      expect(copyIn(right).due).toBe('2026-01-21')
      await store.updateTask(top, 'src', { subtasks: [{ ...child, title: 'Child 2' }] })
      expect(copy.title).toBe('Child 2')
    })

    it('has the schedule of the sub-project move what waits for the task', async () => {
      const next = makeTask({ title: 'Next', start: '2026-01-10', due: '2026-01-11', dependencies: [copyIn(left).id] })
      await store.insertTask(left, next)
      await store.updateTask(top, 'src', { due: '2026-01-20' })
      await store.scheduleAfterChange(top, 'src')
      expect(found(findTaskById(left, next.id)).start >= '2026-01-20').toBe(true)
    })

    it('follows a source the schedule moved', async () => {
      const first = makeTask({ title: 'First', start: '2026-01-01', due: '2026-01-02' })
      await store.insertTask(top, first)
      await store.updateTask(top, 'src', { dependencies: [first.id] })
      await store.updateTask(top, first.id, { due: '2026-02-02' })
      await store.scheduleAfterChange(top, first.id)
      expect(source.start >= '2026-02-02').toBe(true)
      expect(copyIn(left)).toMatchObject({ start: source.start, due: source.due })
    })

    it('leaves projects being unlinked alone, and all of them with the setting off', async () => {
      await store.updateTask(top, 'src', { due: '2026-01-20' }, new Set([left.filePath]))
      expect(copyIn(left).due).toBe('2026-01-09')
      expect(copyIn(right).due).toBe('2026-01-20')
      settings.followSource = false
      await store.updateTask(top, 'src', { due: '2026-01-25' })
      expect(copyIn(right).due).toBe('2026-01-20')
    })
  })
})
