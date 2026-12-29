// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import type { App, Plugin } from 'obsidian'
import { TFile } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeApp, type FakeVault } from '#test/fakeVault'
import type PMPlugin from '#main'
import {
  type ConflictChoice,
  type EditConflict,
  type Project,
  type Task,
  DEFAULT_SETTINGS,
  findTaskById,
  flattenTasks,
  makeTask
} from '@dotpm/core'
import { ProjectStore, VaultIndex } from '#store'
import { TaskEditor } from './TaskEditor'

const asked = vi.hoisted(() => ({
  conflicts: vi.fn<(conflicts: EditConflict[]) => ConflictChoice | null>(),
  deletion: vi.fn<() => boolean>()
}))
vi.mock('./EditConflictModal', () => ({
  resolveEditConflicts: (_app: unknown, conflicts: EditConflict[]) => Promise.resolve(asked.conflicts(conflicts))
}))
vi.mock('#ui/ModalFactory', () => ({ confirmDialog: () => Promise.resolve(asked.deletion()), openTaskByPath: vi.fn() }))

interface Inside {
  task: Task
  parentId: string | null
  closing: boolean
  removed: Map<string, { task: Task; signature: string | null }>
  persistTask: () => Promise<void>
}

describe('saving the task editor', () => {
  let vault: FakeVault
  let store: ProjectStore
  let project: Project
  let plugin: PMPlugin

  const found = (id: string): Task => {
    const task = findTaskById(project, id)
    if (!task) throw new Error(`no task ${id}`)
    return task
  }
  const text = (path: string | undefined): string | null => vault.contentAt(path ?? '')
  const edit = async (path: string | undefined, from: string, to: string): Promise<void> => {
    const file = vault.getAbstractFileByPath(path ?? '')
    if (!(file instanceof TFile)) throw new Error('no note')
    const next = (text(path) ?? '').replace(from, to)
    expect(next).not.toBe(text(path))
    await vault.modify(file, next)
  }
  const open = async (id: string): Promise<Inside> => {
    await store.loadTaskBody(found(id))
    const host = { surface: 'modal' as const, close: () => {}, scope: {} as never }
    return new TaskEditor(plugin.app, plugin, project, found(id), null, () => {}, host) as unknown as Inside
  }
  /** Takes a subtask off, as the menu on its row does. */
  const take = async (editor: Inside, id: string, how: 'detach' | 'delete'): Promise<void> => {
    const task = editor.task.subtasks.find((sub) => sub.id === id)
    if (!task) throw new Error('not listed')
    const signature = how === 'delete' ? (await store.deletionScope(project, [id])).signature : null
    editor.removed.set(id, { task, signature })
    editor.task.subtasks = editor.task.subtasks.filter((sub) => sub !== task)
  }
  const cold = async (): Promise<Project | null> => {
    const index = new VaultIndex(plugin.app, () => plugin.settings)
    index.build()
    return new ProjectStore(plugin.app, () => plugin.settings, index).loadProjectByPath(project.filePath)
  }

  beforeEach(async () => {
    asked.conflicts.mockReset().mockReturnValue(null)
    asked.deletion.mockReset().mockReturnValue(false)
    const made = makeFakeApp({ liveMetadataCache: true })
    vault = made.vault
    const app = made.app as unknown as App
    const settings = { ...DEFAULT_SETTINGS, autoSchedule: false }
    const index = new VaultIndex(app, () => settings)
    const host = { registerEvent: () => undefined, register: () => undefined } as unknown as Plugin
    index.register(host)
    store = new ProjectStore(app, () => settings, index)
    store.registerVaultSync(host)
    plugin = { app, settings, store, index } as unknown as PMPlugin
    project = await store.createProject('Plan', 'Projects')
    await store.insertTask(project, makeTask({ id: 'a', title: 'Alpha', progress: 20 }))
    await store.insertTask(project, makeTask({ id: 'c', title: 'Child', description: 'before' }), 'a')
    await store.insertTask(project, makeTask({ id: 'c1', title: 'Grandchild' }), 'c')
    await vault.create(`${found('c').filePath?.replace('.md', '')}/figure.txt`, 'one')
  })

  it('asks about a field changed on both sides, and keeps the draft while nothing is chosen', async () => {
    const editor = await open('a')
    editor.task.progress = 50
    await edit(found('a').filePath, 'progress: 20', 'progress: 70')
    const before = text(found('a').filePath)
    await expect(editor.persistTask()).rejects.toBeInstanceOf(Error)
    expect(asked.conflicts.mock.calls[0][0]).toMatchObject([{ field: 'progress', mine: 50, theirs: 70 }])
    expect(text(found('a').filePath)).toBe(before)
    expect(editor.task.progress).toBe(50)
    asked.conflicts.mockReturnValue('mine')
    await editor.persistTask()
    expect(text(found('a').filePath)).toContain('progress: 50')
  })

  it('asks where the note is changed between the look and the write', async () => {
    const editor = await open('a')
    editor.task.progress = 50
    asked.conflicts.mockReturnValue('theirs')
    const update = store.updateTask.bind(store)
    vi.spyOn(store, 'updateTask').mockImplementationOnce(async (...args) => {
      await edit(found('a').filePath, 'progress: 20', 'progress: 70')
      return update(...args)
    })
    await editor.persistTask()
    expect(asked.conflicts).toHaveBeenCalled()
    expect(text(found('a').filePath)).toContain('progress: 70')
  })

  it('moves a subtask out to the top level with everything it has', async () => {
    const editor = await open('a')
    editor.task.subtasks[0].priority = 'high'
    await take(editor, 'c', 'detach')
    const path = found('c').filePath
    await edit(path, 'before', 'Written elsewhere')
    await editor.persistTask()
    const again = await cold()
    expect(again?.tasks.map(({ id }) => id)).toEqual(['a', 'c'])
    expect(again && findTaskById(again, 'c')).toMatchObject({ priority: 'high', subtasks: [{ id: 'c1' }] })
    expect(text(path)).toContain('Written elsewhere')
    expect(text(path?.replace('.md', '/figure.txt'))).toBe('one')
  })

  it('deletes a subtask as agreed to, along with an edit and an added one', async () => {
    const editor = await open('a')
    await take(editor, 'c', 'delete')
    editor.task.title = 'Omega'
    editor.task.subtasks.push(makeTask({ id: 'd', title: 'Added' }))
    await editor.persistTask()
    const again = await cold()
    expect(flattenTasks(again?.tasks ?? []).map(({ task }) => task.title)).toEqual(['Omega', 'Added'])
    expect(asked.deletion).not.toHaveBeenCalled()
  })

  it.each(['conflict', 'deletion'])('writes nothing while a changed subtask is unsettled (%s)', async (at) => {
    const editor = await open('a')
    editor.task.title = 'Omega'
    await take(editor, 'c', 'delete')
    const path = found('c').filePath
    if (at === 'conflict') await edit(path, 'before', 'Written elsewhere')
    else await vault.create(`${path?.replace('.md', '')}/new.txt`, 'x')
    const all = (): (string | null)[] => vault.getMarkdownFiles().map((file) => text(file.path))
    const before = all()
    await expect(editor.persistTask()).rejects.toBeInstanceOf(Error)
    expect(asked[at === 'conflict' ? 'conflicts' : 'deletion']).toHaveBeenCalledTimes(1)
    expect(all()).toEqual(before)
    expect(editor.removed.size).toBe(1)
    expect(editor.task.title).toBe('Omega')
  })

  it('keeps a subtask changed since when the editor closes on its own', async () => {
    const editor = await open('a')
    editor.task.title = 'Omega'
    await take(editor, 'c', 'delete')
    await vault.create(`${found('c').filePath?.replace('.md', '')}/new.txt`, 'x')
    editor.closing = true
    await editor.persistTask()
    const again = await cold()
    expect(flattenTasks(again?.tasks ?? []).map(({ task }) => task.title)).toEqual(['Omega', 'Child', 'Grandchild'])
  })

  it('says a task was moved elsewhere before moving it too', async () => {
    await store.insertTask(project, makeTask({ id: 'p', title: 'Phase' }))
    await store.insertTask(project, makeTask({ id: 'q', title: 'Quarter' }))
    const editor = await open('a')
    editor.parentId = 'p'
    await store.moveTask(project, 'a', 'q')
    await expect(editor.persistTask()).rejects.toThrow('Quarter')
    expect(found('q').subtasks.map(({ id }) => id)).toEqual(['a'])
    await editor.persistTask()
    expect(found('p').subtasks.map(({ id }) => id)).toEqual(['a'])
  })
})
