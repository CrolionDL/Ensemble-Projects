import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeApp, type FakeAppLike, type FakeVault } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type Task,
  findTaskById,
  makeTask,
  setLocale
} from '@dotpm/core'
import { saveSnapshots, setBaseline, takeSnapshot, type ProjectRef, ProjectStore, VaultIndex } from '#store'
import { exportReport } from './exportReport'
import { openOnDisk, projectNamesOnDisk } from './openTasks'
import { htmlToPdf } from './pdf'
import { periodChanges } from './changes'
import { type Report, buildReport, defaultPeriod, reportCandidates } from './reportData'
import { renderReportHtml } from './reportHtml'

vi.mock('obsidian', async (original) => ({ ...(await original<object>()), Platform: { isDesktopApp: false } }))
vi.mock('./pdf', () => ({ htmlToPdf: vi.fn(), canPrintPdf: () => true }))

const expectDefined = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected value to be defined')
  return value
}
const NONE = { conclusion: '', risks: '', needs: '' }

describe('reports', () => {
  let fake: FakeAppLike
  let vault: FakeVault
  let settings: PMSettings
  let index: VaultIndex
  let store: ProjectStore
  let root: Project
  let child: Project

  const JAN = (day: number): string => `2026-01-${String(day).padStart(2, '0')}`
  const task = (id: string, over: Partial<Task> = {}): Task =>
    makeTask({ id, title: id, status: 'in-progress', start: JAN(1), due: JAN(20), ...over })
  const ref = (of: Project): ProjectRef => expectDefined(index.projectRef(of.filePath))
  const app = (): App => fake as unknown as App
  const report = (of: Project, texts = NONE): Report => {
    const snapshot = takeSnapshot(index, ref(root), JAN(10))
    return expectDefined(buildReport(index, ref(of), snapshot, { from: JAN(4), next: JAN(20) }, texts))
  }

  beforeEach(async () => {
    setLocale('zh')
    const made = makeFakeApp({ liveMetadataCache: true })
    fake = made.app
    vault = made.vault
    settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(app(), () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app(), () => settings, index)
    root = await store.createProject('总项目', 'Projects', {})
    child = await store.createProject('订单', 'Projects', { parentPath: root.filePath })
    const done = { status: 'done', progress: 100 }
    for (const entry of [
      task('公开完成', { ...done, completed: JAN(5), external: true, description: '内部描述' }),
      task('秘密完成', { ...done, completed: JAN(6) }),
      task('上期完成', { ...done, completed: JAN(2), external: true }),
      task('公开计划', { external: true, assignees: ['张三'] }),
      task('秘密计划'),
      task('以后', { external: true, start: JAN(25), due: JAN(30) }),
      task('取消', { external: true, status: 'cancelled', subtasks: [task('取消的子任务', { external: true })] }),
      task('公开评审', { type: 'milestone', keyMilestone: true, external: true, start: '', due: JAN(8) }),
      task('秘密评审', { type: 'milestone', keyMilestone: true, start: '', due: JAN(15) })
    ]) {
      await store.insertTask(child, entry)
    }
    await setBaseline({ app: app(), index, store }, root.filePath, { date: JAN(1) })
  })

  it('names only what is marked as open to others', () => {
    const made = report(root)
    expect(made.done).toEqual([{ title: '公开完成', project: '订单', date: JAN(5) }])
    expect(made.ahead.map((entry) => entry.title)).toEqual(['公开计划'])
    expect(made.milestones).toMatchObject([{ title: '公开评审', date: JAN(8), late: 2, done: false }])
    const html = renderReportHtml(made)
    for (const hidden of ['秘密', '内部描述', '张三', '取消', '上期完成', '以后']) expect(html).not.toContain(hidden)
    expect(html).toContain('公开评审')
    // The dialog lists the rest, for a tick to let them in.
    const snapshot = takeSnapshot(index, ref(root), JAN(10))
    const all = reportCandidates(index, ref(root), snapshot, { from: JAN(4), next: JAN(20) })
    expect(all.map((entry) => entry.task.title).sort()).toEqual(
      ['公开完成', '公开计划', '公开评审', '秘密完成', '秘密计划', '秘密评审'].sort()
    )
  })

  it('says how many tasks behind the figures go by their dates', async () => {
    expect(renderReportHtml(report(root))).not.toContain('按日期推算')
    await store.updateTask(child, '秘密计划', { progressMode: 'by-date' })
    expect(renderReportHtml(report(root))).toContain('其中 1 个任务按日期推算')
  })

  describe('against the snapshot before', () => {
    const PERIOD = { from: JAN(8), next: JAN(20) }
    const compare = (over = NONE) => {
      const snapshot = takeSnapshot(index, ref(root), JAN(14))
      return expectDefined(buildReport(index, ref(root), snapshot, PERIOD, over))
    }
    const save = async (strip = false): Promise<void> => {
      const { dues, ...rest } = takeSnapshot(index, ref(root), JAN(7))
      await saveSnapshots({ app: app(), index }, [strip ? rest : { ...rest, dues }])
    }

    it('tells what slipped, moved and was finished, and names only what is open to others', async () => {
      await store.updateTask(child, '公开计划', { due: JAN(12) })
      await save()
      await store.updateTask(child, '以后', { due: JAN(28) })
      await store.updateTask(child, '秘密计划', { due: JAN(26) })
      const made = compare()
      expect(made.changes).toEqual([
        { kind: 'late', title: '公开评审', project: '订单', from: JAN(8), date: JAN(8) },
        { kind: 'late', title: '公开计划', project: '订单', from: JAN(12), date: JAN(12) },
        { kind: 'moved', title: '以后', project: '订单', from: JAN(30), date: JAN(28) }
      ])
      const html = renderReportHtml(made)
      expect(html).toContain('新延期 2 项，改期 2 项')
      expect(html).not.toContain('秘密')
    })

    it('opens with sentences made from the figures, and remarks after them', async () => {
      await save()
      await store.updateTask(child, '公开计划', { progress: 80 })
      const made = compare({ ...NONE, conclusion: '补一句' })
      expect(made.overall.points).toBeGreaterThan(0)
      expect(made.conclusion[0]).toMatch(/^总体进度 .+增加 [\d.]+%。$/)
      expect(made.conclusion.at(-1)).toBe('补一句')
      expect(renderReportHtml(made)).toContain('较上期')
    })

    it('compares nothing without an earlier snapshot, and no dates with one that kept none', async () => {
      const changes = () => periodChanges(index, ref(root), takeSnapshot(index, ref(root), JAN(14)), PERIOD)
      expect(changes()).toMatchObject({ previous: null, datesKnown: false })
      expect(renderReportHtml(compare())).not.toContain('较上期')
      await save(true)
      await store.updateTask(child, '以后', { due: JAN(28) })
      expect(changes()).toMatchObject({ previous: { date: JAN(7) }, datesKnown: false })
      expect(changes().list.filter(({ kind }) => kind === 'moved')).toEqual([])
    })
  })

  it('keeps the mark in the note and drops it with the setting', async () => {
    await store.updateTask(child, '秘密计划', { external: true })
    expect(report(root).ahead.map((entry) => entry.title)).toEqual(['公开计划', '秘密计划'])
    await store.updateTask(child, '秘密计划', { external: undefined })
    expect(report(root).ahead.map((entry) => entry.title)).toEqual(['公开计划'])
  })

  it('leaves out sections with nothing in them, and lets no text become markup', () => {
    const plain = renderReportHtml(report(root))
    expect(plain).not.toContain('主要风险')
    const typed = renderReportHtml(
      report(root, { conclusion: '<img src=x>', risks: '- 供应商 "A" 延期\n\n* 人力', needs: '' })
    )
    expect(typed).toContain('&lt;img src=x&gt;')
    expect(typed).toContain('<li>供应商 &quot;A&quot; 延期</li><li>人力</li>')
    expect(typed).not.toContain('需要对方决策')
    expect(typed).not.toMatch(/<script|https?:/)
  })

  it('says so when projects are judged by thresholds of their own', async () => {
    expect(renderReportHtml(report(root))).not.toContain('单独的状态阈值')
    await store.updateProject(child, { config: { delayedLag: 7 } })
    const html = renderReportHtml(report(root))
    expect(html).toContain('订单 *')
    expect(html).toContain('订单: 落后 5% 以内算正常，超过算关注，超过 7% 算延期')
    expect(html).toContain('其余项目：落后 5% 以内算正常，超过算关注，超过 10% 算延期')
  })

  it('takes its figures from the snapshot, whatever happened since', async () => {
    const snapshot = takeSnapshot(index, ref(root), JAN(10))
    const before = expectDefined(snapshot.projects[0].actual)
    await store.updateTask(child, '公开计划', { progress: 80 })
    const period = { from: JAN(4), next: JAN(20) }
    expect(buildReport(index, ref(child), snapshot, period, NONE)).toMatchObject({
      title: '订单',
      overall: { actual: before, depth: 0 },
      projects: [{ title: '订单' }]
    })
    expect(buildReport(index, ref(root), { ...snapshot, projects: [] }, period, NONE)).toBeNull()
  })

  describe('from a snapshot of an earlier day', () => {
    const PERIOD = { from: JAN(4), next: JAN(20) }
    const from = async (): Promise<ReturnType<typeof takeSnapshot>> => {
      await saveSnapshots({ app: app(), index }, [takeSnapshot(index, ref(root), JAN(10))])
      return expectDefined(index.snapshotsOf(ref(root)).at(-1))
    }
    const build = (snapshot: ReturnType<typeof takeSnapshot>): Report =>
      expectDefined(buildReport(index, ref(root), snapshot, PERIOD, NONE))

    it('lists work as it stood then, whatever was finished or moved since', async () => {
      const snapshot = await from()
      const before = build(snapshot)
      await store.updateTask(child, '公开计划', { status: 'done', completed: JAN(9), due: JAN(9) })
      await store.updateTask(child, '以后', { start: JAN(11), due: JAN(12) })
      await store.updateTask(child, '公开完成', { completed: '', status: 'in-progress' })
      const after = build(snapshot)
      expect(after.done).toEqual(before.done)
      expect(after.ahead).toEqual(before.ahead)
      expect(after.conclusion).toEqual(before.conclusion)
    })

    it('names nothing that may no longer be shown, was deleted, or by a name since changed', async () => {
      const snapshot = await from()
      await store.updateTask(child, '公开评审', { title: '改名评审' })
      await store.updateTask(child, '公开计划', { external: undefined })
      await store.deleteTask(child, '公开完成')
      const html = renderReportHtml(build(snapshot))
      expect(html).toContain('改名评审')
      for (const hidden of ['公开评审', '公开计划', '公开完成']) expect(html).not.toContain(hidden)
    })

    it('goes by the tasks as they are now where the snapshot kept none', async () => {
      const { tasks, ...old } = await from()
      expect(tasks).toHaveLength(8)
      await store.updateTask(child, '公开计划', { status: 'done', completed: JAN(9) })
      expect(build(old).done.map(({ title }) => title)).toEqual(['公开完成', '公开计划'])
    })

    describe('of a project that is elsewhere by now', () => {
      const exported = async (made: Report): Promise<string> =>
        expectDefined(vault.contentAt(await exportReport({ app: app() }, ref(root), made, 'html')))

      it('keeps what it said, under the name the project has today', async () => {
        const snapshot = await from()
        const before = build(snapshot)
        await store.updateProject(child, { parentPath: undefined })
        expect(build(snapshot)).toEqual(before)
        await store.updateProject(child, { title: '公开代号' })
        const after = build(snapshot)
        expect(after.done).toMatchObject([{ title: '公开完成', project: '公开代号' }])
        expect(after.ahead).toMatchObject([{ title: '公开计划', project: '公开代号' }])
        const html = await exported(after)
        expect(html).not.toContain('订单')
        expect(html).toBe(renderReportHtml(after))
      })

      it('leaves its name out once it is deleted, still counting it', async () => {
        const snapshot = await from()
        const before = build(snapshot)
        await store.deleteProject(child)
        const after = build(snapshot)
        const html = await exported(after)
        for (const hidden of ['订单', '公开完成', '公开计划', '公开评审']) expect(html).not.toContain(hidden)
        expect(after.overall).toEqual(before.overall)
        expect(after.projects.map(({ title }) => title)).toEqual(['总项目', '未具名项目'])
        const counted = (made: Report): string | undefined => made.conclusion.at(-1)
        expect(counted(after)).toBe(counted(before))
      })

      it('names neither of two projects, nor of two tasks, that share an id', async () => {
        const snapshot = await from()
        const at = expectDefined(findTaskById(child, '公开完成')?.filePath)
        await vault.create(
          at.replace('.md', ' 副本.md'),
          expectDefined(vault.contentAt(at)).replace(/^title: .*$/m, 'title: 冒名')
        )
        const note = expectDefined(vault.contentAt(child.filePath)).replace(/^title: .*$/m, 'title: 另一个')
        await vault.create('Projects/另一个/另一个.md', note)
        const html = await exported(build(snapshot))
        for (const hidden of ['订单', '另一个', '公开完成', '冒名']) expect(html).not.toContain(hidden)
        expect(html).toContain('公开计划')
        expect(html).toContain('未具名项目')
      })

      it('reads its name from disk, and has none for a note that cannot be read', async () => {
        const refs = [ref(root), ref(child)]
        expect([...(await projectNamesOnDisk(app(), refs)).values()]).toEqual(['总项目', '订单'])
        const live = app().vault
        const read = live.read.bind(live)
        const spy = vi
          .spyOn(live, 'read')
          .mockImplementation((file) => (file.path === child.filePath ? Promise.reject(new Error('EIO')) : read(file)))
        expect([...(await projectNamesOnDisk(app(), refs)).values()]).toEqual(['总项目'])
        spy.mockImplementation(async (file) => (await read(file)).replace(/^title: .*订单.*$/m, 'title: 新名'))
        expect((await projectNamesOnDisk(app(), refs)).get(child.id)).toBe('新名')
      })
    })

    it('trusts the note on disk over the index for what is open to others', async () => {
      const listed = child.tasks.flatMap(({ id }) => index.task(id) ?? [])
      const at = expectDefined(child.tasks.find(({ id }) => id === '公开计划')?.filePath)
      const live = app().vault
      const read = live.read.bind(live)
      vi.spyOn(live, 'read').mockImplementation(async (file) =>
        file.path === at ? (await read(file)).replace('external: true', 'external: false') : read(file)
      )
      const open = await openOnDisk(app(), listed)
      expect(index.task('公开计划')?.external).toBe(true)
      expect(open.has('公开计划')).toBe(false)
      expect(open.has('公开完成')).toBe(true)
      expect(open.has('秘密计划')).toBe(false)
    })
  })

  it('starts the period after the last snapshot before it, or a week back', () => {
    const snapshot = takeSnapshot(index, ref(root), JAN(6))
    expect(defaultPeriod(JAN(10), [snapshot])).toEqual({ from: JAN(7), next: JAN(17) })
    expect(defaultPeriod(JAN(10), [])).toEqual({ from: JAN(4), next: JAN(17) })
  })

  it('writes a new file each time, and HTML where a PDF cannot be made', async () => {
    const save = (format: 'html' | 'pdf') => exportReport({ app: app() }, ref(child), report(child), format)
    const first = await save('html')
    expect(first).toBe(`Projects/订单/_reports/订单 进展报告 ${JAN(10)}.html`)
    expect(await save('html')).toBe(first.replace('.html', ' 2.html'))
    vi.mocked(htmlToPdf).mockRejectedValueOnce(new Error('no'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    expect(await save('pdf')).toBe(first.replace('.html', ' 3.html'))
    expect(vault.contentAt(first)).toContain('<!DOCTYPE html>')
  })
})
