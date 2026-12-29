import { type App, TFile } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { ProjectStore, VaultIndex, takeSnapshot } from '#store'
import { type FakeVault, makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type Task,
  defaultStatuses,
  findTaskById,
  hydrateTaskFromFile,
  parseFrontmatter,
  today
} from '@dotpm/core'
import { type DraftEntry, UpdateDraft, type UpdateField } from './UpdateDraft'
import { evaluateDraft } from './evaluate'
import { catchUpWithNotes } from './notes'
import { planUpdate, saveUpdate } from './save'
import { exportReport } from '../report/exportReport'
import { buildReport } from '../report/reportData'

vi.mock('obsidian', async (original) => ({ ...(await original<object>()), Platform: { isDesktopApp: false } }))

describe('weekly update', () => {
  let vault: FakeVault
  let settings: PMSettings
  let host: Pick<PMPlugin, 'app' | 'index' | 'store'>
  let draft: UpdateDraft
  let kept: DraftEntry[] | null

  const project = (name: string, extra = '') =>
    vault.create(`${name}/${name}.md`, `---\npm-project: true\nid: ${name}\ntitle: ${name}\ntaskIds: []\n${extra}---\n`)
  const task = (owner: string, id: string, extra = '') =>
    vault.create(
      `${owner}/_tasks/${id}.md`,
      `---\npm-task: true\nid: ${id}\nprojectId: ${owner}\ntitle: ${id}\n${extra.includes('status:') ? '' : 'status: in-progress\n'}${extra}---\n\nBody of ${id}\n`
    )
  const pathOf = (id: string): string => host.index.task(id)?.path ?? ''
  const note = (id: string): Task => {
    const parsed = parseFrontmatter(vault.contentAt(pathOf(id)) ?? '')
    if (parsed.kind !== 'frontmatter') throw new Error(`cannot read ${id}`)
    return hydrateTaskFromFile(parsed.frontmatter, '', pathOf(id)).task
  }
  const snapshot = (): Map<string, string | null> =>
    new Map(vault.getMarkdownFiles().map((file) => [file.path, vault.contentAt(file.path)]))
  const edit = async (id: string, from: string | RegExp, to: string): Promise<void> => {
    const file = vault.getAbstractFileByPath(pathOf(id))
    if (!(file instanceof TFile)) throw new Error(`no note for ${id}`)
    await vault.modify(file, (vault.contentAt(file.path) ?? '').replace(from, to))
  }
  const load = async (name: string): Promise<Project> => {
    const loaded = await host.store.loadProjectByPath(`${name}/${name}.md`)
    if (!loaded) throw new Error(`no project ${name}`)
    return loaded
  }
  const change = async <K extends UpdateField>(owner: string, id: string, field: K, value: Task[K]): Promise<void> => {
    const loaded = await load(owner)
    const found = findTaskById(loaded, id)
    if (!found) throw new Error(`no task ${id}`)
    draft.set(loaded, found, field, value)
  }
  const plan = () => planUpdate(host, draft)
  const listed = (changes: { taskTitle: string; field: string; from: unknown; to: unknown }[]) =>
    changes.map((c) => [c.taskTitle, c.field, c.from, c.to])

  beforeEach(() => {
    const fake = makeFakeApp({ liveMetadataCache: true })
    vault = fake.vault
    settings = { ...structuredClone(DEFAULT_SETTINGS), statuses: defaultStatuses() }
    const app = fake.app as unknown as App
    const index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => {}, register: () => {} } as never)
    host = { app, index, store: new ProjectStore(app, () => settings, index) }
    kept = null
    draft = new UpdateDraft(null, (entries) => (kept = entries && structuredClone(entries)))
  })

  it('lists the tasks handed down that will follow, and then moves just those', async () => {
    await project('Top')
    await project('Sub', 'parent: "[[Top/Top]]"\n')
    await project('Own', 'parent: "[[Top/Top]]"\n')
    await task('Top', 'src', 'due: 2026-03-15\n')
    await task('Sub', 'follows', 'due: 2026-03-15\ndistributedFrom: src\n')
    await task('Own', 'differs', 'due: 2026-03-12\ndistributedFrom: src\n')
    const heard = vi.fn<() => void>()
    host.store.onCopiesFollowed(heard)
    await change('Top', 'src', 'due', '2026-03-20')
    const planned = await plan()
    expect(listed(planned.side)).toEqual([['follows', 'due', '2026-03-15', '2026-03-20']])
    expect(note('follows').due).toBe('2026-03-15')
    expect(heard).not.toHaveBeenCalled()
    const result = await saveUpdate(host, draft, planned)
    expect(result).toMatchObject({ failed: [], sideDiffers: false })
    expect([note('src').due, note('follows').due, note('differs').due]).toEqual([
      '2026-03-20',
      '2026-03-20',
      '2026-03-12'
    ])
    expect(heard).toHaveBeenCalledOnce()
  })

  it('writes exactly what the list shows, across projects', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\ndue: "2026-03-01"\n')
    await task('A', 'a2', 'progress: 20\n')
    await project('B')
    await task('B', 'b1', 'progress: 0\n')
    host.index.build()
    await change('A', 'a1', 'progress', 50)
    await change('A', 'a1', 'due', '2026-03-08')
    await change('B', 'b1', 'status', 'blocked')
    const before = snapshot()

    const shown = await plan()
    expect(snapshot()).toEqual(before)
    expect(listed(shown.changes)).toEqual([
      ['a1', 'progress', 20, 50],
      ['a1', 'due', '2026-03-01', '2026-03-08'],
      ['b1', 'status', 'in-progress', 'blocked']
    ])
    const result = await saveUpdate(host, draft, shown)
    expect(result).toMatchObject({ failed: [], side: [], sideDiffers: false })
    expect(result?.saved).toHaveLength(3)
    expect(note('a1')).toMatchObject({ progress: 50, due: '2026-03-08', status: 'in-progress' })
    expect(note('b1')).toMatchObject({ status: 'blocked', progress: 0 })
    expect(vault.contentAt(pathOf('a2'))).toBe(before.get(pathOf('a2')))
    expect(vault.contentAt(pathOf('a1'))).toContain('Body of a1')
    expect(draft.count).toBe(0)
    expect(kept).toBeNull()
  })

  it('writes nothing until confirmed, and survives a restart in between', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\n')
    host.index.build()
    const before = snapshot()
    await change('A', 'a1', 'progress', 50)
    await plan()
    expect(snapshot()).toEqual(before)
    const restored = new UpdateDraft(JSON.parse(JSON.stringify(kept)))
    expect(restored.entries()).toEqual(draft.entries())
    await change('A', 'a1', 'progress', 20)
    expect(draft.count).toBe(0)
    expect(new UpdateDraft('junk').count + new UpdateDraft([null, { taskId: 1 }]).count).toBe(0)
  })

  it.each([
    ['external: true\n', '', 'external', undefined],
    ['', 'keyMilestone: true\n', 'keyMilestone', true],
    ['', 'attentionLag: 3\n', 'attentionLag', 3],
    ['', 'delayedDays: false\n', 'delayedDays', false]
  ] as const)('leaves alone what its note was given since the draft (%s → %s)', async (was, now, field, value) => {
    await project('A')
    await task('A', 'a1', `progress: 20\n${was}`)
    host.index.build()
    await change('A', 'a1', 'progress', 50)
    await edit('a1', was || /(?=progress: 20\n)/, now)
    const result = await saveUpdate(host, draft, await plan())
    expect(result?.saved).toHaveLength(1)
    expect(note('a1')).toMatchObject({ progress: 50 })
    expect(note('a1')[field]).toBe(value)
  })

  it('shows and saves a start that moves along with an earlier due date', async () => {
    settings.autoSchedule = false
    await project('A')
    await task('A', 'a1', 'start: "2026-01-20"\ndue: "2026-01-30"\n')
    host.index.build()
    await change('A', 'a1', 'due', '2026-01-10')
    const shown = await plan()
    expect(shown.side).toMatchObject([{ taskId: 'a1', field: 'start', from: '2026-01-20', to: '2026-01-10' }])
    const result = await saveUpdate(host, draft, shown)
    expect(result).toMatchObject({ failed: [], sideDiffers: false })
    expect(note('a1')).toMatchObject({ start: '2026-01-10', due: '2026-01-10' })
  })

  it('goes through the tasks of a project a set number of times, however many there are', async () => {
    const visits = async (name: string, count: number): Promise<number> => {
      await project(name)
      for (let i = 0; i < count; i++) await task(name, `${name}${i}`)
      host.index.build()
      const loaded = await load(name)
      let seen = 0
      const { tasks } = loaded
      Object.defineProperty(loaded, 'tasks', {
        get: () => {
          seen++
          return tasks
        }
      })
      await catchUpWithNotes(host.app, loaded)
      return seen
    }
    expect(await visits('S', 5)).toBe(await visits('L', 120))
  })

  it('names no task in a report from an earlier snapshot once its permission was withdrawn during the update', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\nexternal: true\nstart: "2026-01-01"\ndue: "2026-01-12"\n')
    host.index.build()
    const top = host.index.projectRef('A/A.md')
    if (!top) throw new Error('no project')
    const period = { from: '2026-01-04', next: '2026-01-20' }
    const texts = { conclusion: '', risks: '', needs: '' }
    const snapshot = takeSnapshot(host.index, top, '2026-01-10')
    expect(buildReport(host.index, top, snapshot, period, texts)?.ahead).toHaveLength(1)

    await change('A', 'a1', 'progress', 50)
    await edit('a1', 'external: true\n', '')
    await saveUpdate(host, draft, await plan())
    host.index.build()
    const report = buildReport(host.index, top, snapshot, period, texts)
    if (!report) throw new Error('no report')
    const path = await exportReport(host, top, report, 'html')
    expect(vault.contentAt(path)).toContain('<!DOCTYPE html>')
    expect(vault.contentAt(path)).not.toContain('a1')
  })

  it('holds a change back when its note took another value meanwhile', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\n')
    host.index.build()
    await change('A', 'a1', 'progress', 50)
    await edit('a1', 'progress: 20', 'progress: 70')
    const shown = await plan()
    expect(shown.changes).toEqual([])
    expect(shown.blocked[0].issue).toMatchObject({ kind: 'conflict' })
    await saveUpdate(host, draft, shown)
    expect(note('a1').progress).toBe(70)
    expect(draft.count).toBe(1)

    draft.rebase(draft.entries()[0], 'progress', 70)
    await saveUpdate(host, draft, await plan())
    expect(note('a1').progress).toBe(50)
  })

  it('keeps an edit made elsewhere to another property, even one the store has not read', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\npriority: low\n')
    await task('A', 'a2', 'progress: 20\n')
    host.index.build()
    await change('A', 'a1', 'progress', 50)
    await edit('a1', 'priority: low', 'priority: high\nassignees:\n  - Ann')
    await edit('a2', 'progress: 20', 'progress: 80')
    await saveUpdate(host, draft, await plan())
    expect(note('a1')).toMatchObject({ progress: 50, priority: 'high', assignees: ['Ann'] })
    expect(note('a2').progress).toBe(80)
  })

  it('writes nothing when the notes change while the list is open', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\n')
    await task('A', 'a2', 'progress: 20\n')
    host.index.build()
    await change('A', 'a1', 'progress', 50)
    await change('A', 'a2', 'progress', 50)
    const shown = await plan()
    await edit('a2', 'progress: 20', 'progress: 60')
    const before = snapshot()
    expect(await saveUpdate(host, draft, shown)).toBeNull()
    expect(snapshot()).toEqual(before)
  })

  it('refuses progress the limit, the steps, the status or the subtasks rule out', async () => {
    await project('A')
    for (const id of ['over', 'between', 'finished', 'parent']) await task('A', id, 'progress: 20\n')
    await task('A', 'levels', 'progress: 0\nprogressScale: [0, 30, 70, 100]\n')
    await task('A', 'child', 'progress: 40\nparentId: parent\n')
    host.index.build()
    await change('A', 'over', 'progress', 95)
    await change('A', 'between', 'progress', 33)
    await change('A', 'finished', 'progress', 50)
    await change('A', 'finished', 'status', 'done')
    await change('A', 'parent', 'progress', 50)
    await change('A', 'levels', 'progress', 30)
    const { changes, blocked } = await plan()
    expect(listed(changes)).toEqual(
      expect.arrayContaining([
        ['finished', 'status', 'in-progress', 'done'],
        ['levels', 'progress', 0, 30]
      ])
    )
    expect(changes).toHaveLength(2)
    expect(blocked.map((c) => [c.taskTitle, c.issue?.kind]).sort()).toEqual([
      ['between', 'invalid'],
      ['finished', 'invalid'],
      ['over', 'invalid'],
      ['parent', 'invalid']
    ])
  })

  it('checks a status against the list of its own project', async () => {
    const own =
      'config:\n  statuses:\n    - id: draft\n      label: Draft\n      color: "#111111"\n      complete: false\n'
    await project('A', own)
    await task('A', 'a1', 'status: draft\n')
    await project('B')
    await task('B', 'b1')
    host.index.build()
    await change('A', 'a1', 'status', 'review')
    await change('B', 'b1', 'status', 'review')
    const { changes, blocked } = await plan()
    expect(changes.map((c) => c.taskTitle)).toEqual(['b1'])
    expect(blocked.map((c) => c.taskTitle)).toEqual(['a1'])
  })

  it('previews a parent from its subtasks as changed', async () => {
    await project('A')
    await task('A', 'parent', 'progress: 0\n')
    await task('A', 'c1', 'progress: 20\nparentId: parent\n')
    host.index.build()
    await change('A', 'c1', 'progress', 60)
    const loaded = await load('A')
    const { applied } = evaluateDraft(loaded, host.store.configFor(loaded), draft.entries())
    expect(applied.get('parent')?.subtasks[0].progress).toBe(60)
    expect(findTaskById(loaded, 'c1')?.progress).toBe(20)
  })

  describe('with dates that follow', () => {
    const chain = async (): Promise<void> => {
      await project('A')
      await task('A', 'a1', 'start: "2026-03-01"\ndue: "2026-03-05"\n')
      await task('A', 'a2', 'start: "2026-03-06"\ndue: "2026-03-10"\ndependencies:\n  - a1\n')
      await project('B')
      await task('B', 'b1', 'start: "2026-03-11"\ndue: "2026-03-12"\ndependencies:\n  - a2\n')
      host.index.build()
    }

    it('shows what scheduling moves beforehand, and moves just that', async () => {
      await chain()
      await change('A', 'a1', 'due', '2026-03-08')
      const before = snapshot()
      const shown = await plan()
      expect(snapshot()).toEqual(before)
      expect(listed(shown.side)).toEqual([
        ['a2', 'start', '2026-03-06', '2026-03-08'],
        ['a2', 'due', '2026-03-10', '2026-03-12'],
        ['b1', 'start', '2026-03-11', '2026-03-12'],
        ['b1', 'due', '2026-03-12', '2026-03-13']
      ])
      const result = await saveUpdate(host, draft, shown)
      expect(result).toMatchObject({ failed: [], sideDiffers: false })
      expect(note('a2')).toMatchObject({ start: '2026-03-08', due: '2026-03-12' })
      expect(note('b1')).toMatchObject({ start: '2026-03-12', due: '2026-03-13' })
      expect(await load('A').then((p) => findTaskById(p, 'a2')?.due)).toBe('2026-03-12')
    })

    it('says so when it moves a date typed in the same update', async () => {
      await chain()
      await change('A', 'a1', 'due', '2026-03-20')
      await change('A', 'a2', 'due', '2026-03-12')
      const shown = await plan()
      expect(shown.side.filter((s) => s.overrides).map((s) => [s.taskTitle, s.from, s.to])).toEqual([
        ['a2', '2026-03-12', '2026-03-26']
      ])
      const result = await saveUpdate(host, draft, shown)
      expect(result).toMatchObject({ failed: [], sideDiffers: false })
      expect(note('a2').due).toBe('2026-03-26')
      expect(draft.count).toBe(0)
    })

    it('moves nothing with auto-scheduling off', async () => {
      settings.autoSchedule = false
      await chain()
      await change('A', 'a1', 'due', '2026-03-08')
      expect((await plan()).side).toEqual([])
    })

    it('lists the completion date a finished status brings', async () => {
      await chain()
      await change('A', 'a2', 'status', 'done')
      const shown = await plan()
      expect(listed(shown.side)).toEqual([['a2', 'completed', '', today().toString()]])
      await saveUpdate(host, draft, shown)
      expect(note('a2').completed).toBe(today().toString())
    })
  })

  it('says which changes were written when some could not be, and keeps the rest', async () => {
    await project('A')
    await task('A', 'a1', 'progress: 20\n')
    await task('A', 'a2', 'progress: 20\n')
    await project('B')
    await task('B', 'b1', 'progress: 20\n')
    host.index.build()
    for (const [owner, id] of [
      ['A', 'a1'],
      ['A', 'a2'],
      ['B', 'b1']
    ]) {
      await change(owner, id, 'progress', 50)
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fileManager } = host.app
    const real = fileManager.processFrontMatter.bind(fileManager)
    vi.spyOn(fileManager, 'processFrontMatter').mockImplementation((file, fn) =>
      file.path === pathOf('a2') ? Promise.reject(new Error('locked')) : real(file, fn)
    )
    const result = await saveUpdate(host, draft, await plan())
    expect(result?.saved.map((c) => c.taskTitle)).toEqual(['a1', 'b1'])
    expect(result?.failed.map((f) => [f.change.taskTitle, f.reason])).toEqual([
      ['a2', expect.stringContaining('locked')]
    ])
    expect(draft.entries().map((entry) => entry.taskId)).toEqual(['a2'])
    expect(note('a1').progress).toBe(50)
    expect(note('a2').progress).toBe(20)
    // The value that never landed must not linger as if it had.
    expect(findTaskById(await load('A'), 'a2')?.progress).toBe(20)

    vi.restoreAllMocks()
    await saveUpdate(host, draft, await plan())
    expect(note('a2').progress).toBe(50)
  })

  it('leaves an unreadable note and a missing task alone, and saves the others', async () => {
    await project('A')
    for (const id of ['a1', 'broken', 'gone']) await task('A', id, 'progress: 20\n')
    host.index.build()
    for (const id of ['a1', 'broken', 'gone']) await change('A', id, 'progress', 50)
    const broken = pathOf('broken')
    await edit('broken', 'progress: 20', 'progress: [20')
    const text = vault.contentAt(broken)
    const loaded = await load('A')
    await host.store.deleteTask(loaded, 'gone')
    const shown = await plan()
    expect(shown.blocked.map((c) => [c.taskTitle, c.issue?.kind]).sort()).toEqual([
      ['broken', 'unreadable'],
      ['gone', 'missing']
    ])
    const result = await saveUpdate(host, draft, shown)
    expect(result?.saved.map((c) => c.taskTitle)).toEqual(['a1'])
    expect(vault.contentAt(broken)).toBe(text)
  })
})
