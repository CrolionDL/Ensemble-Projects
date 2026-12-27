import type { App, Plugin } from 'obsidian'
import { TFile } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeApp, type FakeVault } from '#test/fakeVault'
import { DEFAULT_SETTINGS, type PMSettings, type Project, findTaskById, flattenTasks, makeTask } from '@dotpm/core'
import { ProjectStore } from './ProjectStore'
import { VaultIndex } from './VaultIndex'

const found = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected value to be defined')
  return value
}
const SETTINGS: PMSettings = { ...DEFAULT_SETTINGS, autoSchedule: false }

describe('edits made to notes from elsewhere', () => {
  let app: App
  let vault: FakeVault
  let index: VaultIndex
  let store: ProjectStore
  let project: Project

  const pathOf = (id: string, of = project): string => found(findTaskById(of, id)?.filePath)
  const text = (id: string): string => found(vault.contentAt(pathOf(id)))
  const edit = async (path: string, from: string | RegExp, to: string): Promise<void> => {
    const file = vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) throw new Error(`no note at ${path}`)
    const before = found(vault.contentAt(path))
    const after = before.replace(from, to)
    if (after === before) throw new Error(`nothing to replace in ${path}`)
    await vault.modify(file, after)
  }
  /** Everything read again from the notes, as after a restart. */
  const cold = async (path: string): Promise<Project> => {
    const fresh = new VaultIndex(app, () => SETTINGS)
    fresh.build()
    return found(await new ProjectStore(app, () => SETTINGS, fresh).loadProjectByPath(path))
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    const made = makeFakeApp({ liveMetadataCache: true })
    app = made.app as unknown as App
    vault = made.vault
    index = new VaultIndex(app, () => SETTINGS)
    const plugin = { registerEvent: () => undefined, register: () => undefined } as unknown as Plugin
    index.register(plugin)
    store = new ProjectStore(app, () => SETTINGS, index)
    store.registerVaultSync(plugin)
    project = await store.createProject('Plan', 'Projects')
    await store.insertTask(project, makeTask({ id: 'a', title: 'Alpha', progress: 20, external: true }))
    await store.insertTask(project, makeTask({ id: 'b', title: 'Beta', dependencies: ['a'] }))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not put back a permission withdrawn in the note moments ago', async () => {
    await edit(pathOf('a'), /^external: true\n/m, '')
    await store.updateTask(project, 'a', { progress: 50 })
    expect(text('a')).toContain('progress: 50')
    expect(text('a')).not.toContain('external: true')
    expect(findTaskById(project, 'a')?.external).toBeFalsy()
  })

  it('keeps every other field changed in the note, whichever it is', async () => {
    await edit(pathOf('a'), 'external: true', 'external: true\nkeyMilestone: true\nattentionLag: 3\ntimeEstimate: 8')
    await store.updateTask(project, 'a', { title: 'Alpha two' })
    for (const line of ['keyMilestone: true', 'attentionLag: 3', 'timeEstimate: 8']) expect(text('a')).toContain(line)
  })

  it('picks up an edit made right after its own write', async () => {
    await store.updateTask(project, 'a', { progress: 50 })
    await vi.advanceTimersByTimeAsync(200)
    await edit(pathOf('a'), 'progress: 50', 'progress: 70')
    await vi.advanceTimersByTimeAsync(8000)
    expect(findTaskById(project, 'a')?.progress).toBe(70)
  })

  it('does not reload for its own writes', async () => {
    const task = findTaskById(project, 'a')
    await store.updateTask(project, 'a', { progress: 50 })
    await vi.advanceTimersByTimeAsync(8000)
    expect(findTaskById(project, 'a')).toBe(task)
  })

  it('leaves the note alone when the write fails, and saves on the next try', async () => {
    const before = text('a')
    const failing = vi.spyOn(vault, 'process').mockRejectedValueOnce(new Error('disk full'))
    await store.updateTask(project, 'a', { progress: 50 }).catch(() => undefined)
    failing.mockRestore()
    expect(text('a')).toBe(before)
    await store.updateTask(project, 'a', { progress: 60 })
    expect(text('a')).toContain('progress: 60')
    expect(text('a')).toContain('external: true')
  })

  describe('renaming', () => {
    it('keeps what a task depends on it when it is renamed, after everything is read again', async () => {
      await store.updateTask(project, 'a', { title: 'Omega' })
      expect(pathOf('a')).toContain('omega')
      const again = await cold(project.filePath)
      expect(findTaskById(again, 'b')?.dependencies).toEqual(['a'])
    })

    it('keeps the source of a copy in another project', async () => {
      const other = await store.createProject('Other', 'Projects')
      await store.insertTask(other, makeTask({ id: 'copy', title: 'Alpha', distributedFrom: 'a' }))
      await store.updateTask(project, 'a', { title: 'Omega' })
      const again = await cold(other.filePath)
      expect(findTaskById(again, 'copy')?.distributedFrom).toBe('a')
    })

    it('keeps the source of a copy when the project of the source is renamed', async () => {
      const other = await store.createProject('Other', 'Projects')
      await store.insertTask(other, makeTask({ id: 'copy', title: 'Alpha', distributedFrom: 'a' }))
      await store.updateProject(project, { title: 'New plan' })
      expect(project.filePath).toContain('New plan')
      expect(findTaskById(await cold(other.filePath), 'copy')?.distributedFrom).toBe('a')
      const again = await cold(project.filePath)
      expect(flattenTasks(again.tasks).map(({ task }) => task.id)).toEqual(['a', 'b'])
      expect(findTaskById(again, 'b')?.dependencies).toEqual(['a'])
    })

    it('keeps the tree above and below a renamed task, and the files kept with it', async () => {
      await store.insertTask(project, makeTask({ id: 'a1', title: 'Child' }), 'a')
      const folder = pathOf('a').replace(/\.md$/, '')
      await vault.create(`${folder}/figure.txt`, 'x')
      await store.updateTask(project, 'a', { title: 'Omega' })
      const again = await cold(project.filePath)
      expect(findTaskById(again, 'a')?.subtasks.map(({ id }) => id)).toEqual(['a1'])
      expect(vault.contentAt(`${pathOf('a').replace(/\.md$/, '')}/figure.txt`)).toBe('x')
    })
  })

  describe('two notes with one id', () => {
    const copyOf = async (id: string): Promise<string> => {
      const path = pathOf(id).replace(/\.md$/, ' copy.md')
      await vault.create(path, text(id))
      return path
    }

    it('are found, change nothing until settled, and can then be told apart', async () => {
      const copy = await copyOf('a')
      const original = pathOf('a')
      expect(index.findTaskIdClashes().map((refs) => refs.map(({ path }) => path).sort())).toEqual([
        [copy, original].sort()
      ])
      expect(index.findTaskIdCollisions().size).toBe(0)
      const before = [text('a'), vault.contentAt(copy)]
      await expect(store.updateTask(project, 'a', { progress: 90 })).rejects.toThrow('Alpha')
      await expect(store.updateTasks(project, ['b', 'a'], { progress: 90 })).rejects.toThrow('Alpha')
      await expect(store.deleteTask(project, 'a')).rejects.toThrow('Alpha')
      expect([text('a'), vault.contentAt(copy)]).toEqual(before)
      expect(text('b')).not.toContain('progress: 90')
      await store.updateTask(project, 'b', { progress: 30 })

      await store.renewTaskIds([copy])
      expect(index.findTaskIdClashes()).toEqual([])
      const again = await cold(project.filePath)
      expect(again.tasks).toHaveLength(3)
      expect(new Set(again.tasks.map(({ id }) => id)).size).toBe(3)
      expect(findTaskById(again, 'b')?.dependencies).toEqual(['a'])
      expect(findTaskById(again, 'a')?.filePath).toBe(original)
    })

    it('are no conflict where one is archived', async () => {
      const kept = text('b')
      await store.archiveTask(project, 'b')
      await vault.create('Projects/Plan/_tasks/beta again.md', kept)
      expect(index.findTaskIdClashes()).toEqual([])
    })
  })

  it('refuses a status its project does not have, writing nothing', async () => {
    const before = text('a')
    await expect(store.updateTask(project, 'a', { status: 'peer-complete' })).rejects.toThrow('Plan')
    await expect(store.updateTasks(project, ['b', 'a'], { status: 'peer-complete' })).rejects.toThrow('Plan')
    expect(text('a')).toBe(before)
  })
})
