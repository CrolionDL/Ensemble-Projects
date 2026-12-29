import type { App, Plugin } from 'obsidian'
import { TFile } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeApp, type FakeVault } from '#test/fakeVault'
import { DEFAULT_SETTINGS, type PMSettings, type Project, findTaskById, flattenTasks, makeTask } from '@dotpm/core'
import { BaselineChangedError, draftBaselines, draftSignature, setBaseline } from './Baselines'
import { NotesChangedError } from './noteValues'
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

    it.each(['original', 'copy'])(
      'stay apart when edited before the %s that gave up the id is read again',
      async (loser) => {
        const original = pathOf('a')
        const copy = await copyOf('a')
        const [renewed, kept] = loser === 'original' ? [original, copy] : [copy, original]
        await store.renewTaskIds([renewed])
        const id = /^id: (.*)$/m.exec(found(vault.contentAt(renewed)))?.[1]
        const before = [vault.contentAt(original), vault.contentAt(copy)]
        // What is on screen may still be the note that gave its id up: then nothing is written.
        const saved = await store.updateTask(project, 'a', { progress: 80 }).then(
          () => true,
          (e: unknown) => {
            expect(e).toBeInstanceOf(NotesChangedError)
            return false
          }
        )
        if (!saved) expect([vault.contentAt(original), vault.contentAt(copy)]).toEqual(before)
        expect(index.findTaskIdClashes()).toEqual([])
        await store.updateTask(project, 'a', { progress: 90 })
        expect(vault.contentAt(kept)).toContain('progress: 90')
        expect(vault.contentAt(renewed)).toContain('progress: 20')
        expect(vault.contentAt(renewed)).toContain(`id: ${id}`)
        const again = await cold(project.filePath)
        expect(again.tasks).toHaveLength(3)
        expect(findTaskById(again, 'a')?.filePath).toBe(kept)
        expect(findTaskById(again, 'b')?.dependencies).toEqual(['a'])
        expect(index.task('a')?.path).toBe(kept)
      }
    )

    it('are no conflict where one is archived', async () => {
      const kept = text('b')
      await store.archiveTask(project, 'b')
      await vault.create('Projects/Plan/_tasks/beta again.md', kept)
      expect(index.findTaskIdClashes()).toEqual([])
    })
  })

  describe('a note changed before the store has read it again', () => {
    /** Obsidian's cache as it is right after a change: still what the note said before. */
    const lagging = (path: string): void => {
      const { metadataCache } = app
      const file = found(vault.getAbstractFileByPath(path)) as Parameters<typeof metadataCache.getFileCache>[0]
      const old = metadataCache.getFileCache(file)
      const read = metadataCache.getFileCache.bind(metadataCache)
      vi.spyOn(metadataCache, 'getFileCache').mockImplementation((asked) => (asked.path === path ? old : read(asked)))
    }

    /** Beta's own note names Alpha as its parent; Alpha's doesn't list it yet. */
    const putUnderAlpha = (): Promise<void> => {
      const file = vault.getAbstractFileByPath(pathOf('b'))
      if (!(file instanceof TFile)) throw new Error('no note')
      return app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        fm.parentId = '[[alpha|Alpha]]'
      })
    }

    it.each([0, 299, 301])('refuses another value for the same field %i ms later, writing nothing', async (wait) => {
      if (wait < 300) lagging(pathOf('a'))
      await edit(pathOf('a'), 'progress: 20', 'progress: 70')
      const before = text('a')
      const edited = store.updateTask(project, 'a', { progress: 50 })
      await expect(edited).rejects.toThrow(NotesChangedError)
      expect(text('a')).toBe(before)
      await vi.advanceTimersByTimeAsync(wait)
      expect(text('a')).toBe(before)
      // Seen as it is now, it can be changed.
      await store.updateTask(project, 'a', { progress: 50 })
      expect(text('a')).toContain('progress: 50')
    })

    it('takes both where they are different fields, and hands on the text of the note', async () => {
      await store.loadTaskBody(found(findTaskById(project, 'a')))
      lagging(pathOf('a'))
      await edit(pathOf('a'), 'progress: 20', 'progress: 70')
      await edit(pathOf('a'), /\n\nProject:/, '\n\nWritten elsewhere\n\nProject:')
      await store.updateTask(project, 'a', { due: '2027-03-01' })
      for (const line of ['progress: 70', '2027-03-01', 'Written elsewhere']) expect(text('a')).toContain(line)
    })

    it('follows a parent changed in the note alone', async () => {
      await putUnderAlpha()
      await store.updateTask(project, 'b', { progress: 50 })
      expect(text('b')).toContain('[[alpha|Alpha]]')
      expect(text('b')).toContain('progress: 50')
      for (const read of [project, await cold(project.filePath)]) {
        expect(read.tasks.map(({ id }) => id)).toEqual(['a'])
        expect(flattenTasks(read.tasks).filter(({ task }) => task.id === 'b')).toHaveLength(1)
      }
    })

    it('does not put a task under another that was moved below it meanwhile', async () => {
      await putUnderAlpha()
      const before = [text('a'), text('b')]
      await expect(store.moveTask(project, 'a', 'b')).rejects.toThrow(NotesChangedError)
      expect([text('a'), text('b')]).toEqual(before)
      expect(flattenTasks((await cold(project.filePath)).tasks)).toHaveLength(2)
    })

    it('makes no baseline of dates that are out of date by the time it is confirmed', async () => {
      const host = { app, index, store }
      await store.updateTask(project, 'a', { due: '2027-01-10' })
      const first = await setBaseline(host, project.filePath)
      const kept = vault.contentAt(first[0].path)
      const shown = draftSignature(await draftBaselines(host, project.filePath))
      lagging(pathOf('a'))
      await edit(pathOf('a'), '2027-01-10', '2027-02-20')
      const options = { reason: 'Moved', confirmed: shown }
      await expect(setBaseline(host, project.filePath, options)).rejects.toThrow(BaselineChangedError)
      expect(index.baselinesOf(found(index.projectRef(project.filePath)))).toHaveLength(1)
      const confirmed = draftSignature(await draftBaselines(host, project.filePath))
      const [second] = await setBaseline(host, project.filePath, { reason: 'Moved', confirmed })
      expect(second.tasks.find(({ id }) => id === 'a')?.due).toBe('2027-02-20')
      expect(vault.contentAt(first[0].path)).toBe(kept)
    })
  })

  describe('taking a subtask away', () => {
    let folder: string
    const files = (): (string | null)[] =>
      ['a', 'c', 'c1']
        .map((id) => pathOf(id))
        .concat(`${folder}/plan.txt`)
        .map((path) => vault.contentAt(path))
    const agreed = async (): Promise<string> => (await store.deletionScope(project, ['c'])).signature

    beforeEach(async () => {
      await store.insertTask(project, makeTask({ id: 'c', title: 'Child', description: 'before' }), 'a')
      await store.insertTask(project, makeTask({ id: 'c1', title: 'Grandchild' }), 'c')
      folder = pathOf('c').replace(/\.md$/, '')
      await vault.create(`${folder}/plan.txt`, 'one')
    })

    it('never happens because a list left it out', async () => {
      await store.updateTask(project, 'a', { subtasks: [], progress: 40 })
      expect(files()).not.toContain(null)
      const again = await cold(project.filePath)
      expect(findTaskById(again, 'a')?.subtasks.map(({ id }) => id)).toEqual(['c'])
    })

    it('counts what goes along, and deletes it once agreed to', async () => {
      expect(await store.deletionScope(project, ['c'])).toMatchObject({ subtasks: 1, attachments: 1 })
      const paths = [pathOf('c'), pathOf('c1'), `${folder}/plan.txt`]
      await store.deleteTask(project, 'c', await agreed())
      expect(paths.map((path) => vault.contentAt(path))).toEqual([null, null, null])
      expect(flattenTasks((await cold(project.filePath)).tasks).map(({ task }) => task.id)).toEqual(['a', 'b'])
    })

    const changes: [string, () => Promise<unknown>][] = [
      ['its text was changed', () => edit(pathOf('c'), 'before', 'New text')],
      ['a task under it was changed', () => edit(pathOf('c1'), 'progress: 0', 'progress: 10')],
      ['a task was added under it', () => store.insertTask(project, makeTask({ title: 'Late' }), 'c')],
      ['a file was added', () => vault.create(`${folder}/new.txt`, 'x')],
      ['a file was replaced under its name', () => edit(`${folder}/plan.txt`, 'one', 'two')]
    ]
    it.each(changes)('stops when, after it was agreed to, %s', async (_, change) => {
      const signature = await agreed()
      await change()
      const before = files()
      await expect(store.deleteTask(project, 'c', signature)).rejects.toThrow(NotesChangedError)
      expect(files()).toEqual(before)
      expect(before).not.toContain(null)
    })

    it('stops when a file with it cannot be read', async () => {
      const signature = await agreed()
      vi.spyOn(vault, 'readBinary').mockRejectedValue(new Error('EIO'))
      await expect(store.deletionScope(project, ['c'])).rejects.toThrow('plan')
      await expect(store.deleteTask(project, 'c', signature)).rejects.toThrow('plan')
      expect(files()).not.toContain(null)
    })
  })

  it.each([false, true])(
    'renames a task and adds one under it in one save (links followed by Obsidian: %s)',
    async (follows) => {
      await store.insertTask(project, makeTask({ id: 'c', title: 'Child' }), 'a')
      if (follows) {
        const { fileManager } = app
        const rename = fileManager.renameFile.bind(fileManager)
        vi.spyOn(fileManager, 'renameFile').mockImplementation(async (file, to) => {
          const from = file.path.split('/').at(-1)?.replace('.md', '')
          await rename(file, to)
          const name = to.split('/').at(-1)?.replace('.md', '')
          for (const note of vault.getMarkdownFiles()) {
            const content = found(vault.contentAt(note.path))
            const next = content.replaceAll(`[[${from}|`, `[[${name}|`)
            if (next !== content) await vault.modify(note, next)
          }
        })
      }
      const subtasks = [...found(findTaskById(project, 'a')).subtasks].map((sub) => ({ ...sub, title: 'Child too' }))
      await store.updateTask(project, 'a', {
        title: 'Omega',
        subtasks: [...subtasks, makeTask({ id: 'd', title: 'Added' })]
      })
      for (const id of ['c', 'd']) expect(text(id)).toMatch(/parentId: .*omega/)
      expect(text('b')).toMatch(/omega/)
      const again = await cold(project.filePath)
      expect(findTaskById(again, 'a')?.subtasks.map(({ id }) => id)).toEqual(['c', 'd'])
      expect(findTaskById(again, 'c')?.title).toBe('Child too')
      expect(findTaskById(again, 'b')?.dependencies).toEqual(['a'])
      expect(again.tasks.map(({ id }) => id)).toEqual(['a', 'b'])
    }
  )

  it('refuses a status its project does not have, writing nothing', async () => {
    const before = text('a')
    await expect(store.updateTask(project, 'a', { status: 'peer-complete' })).rejects.toThrow('Plan')
    await expect(store.updateTasks(project, ['b', 'a'], { status: 'peer-complete' })).rejects.toThrow('Plan')
    expect(text('a')).toBe(before)
  })
})
