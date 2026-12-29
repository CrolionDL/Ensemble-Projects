import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeApp, type FakeVault } from '#test/fakeVault'
import type PMPlugin from '#main'
import { DEFAULT_SETTINGS, type Project, type WeekSnapshot, findTaskById, makeTask, setLocale } from '@dotpm/core'
import { ProjectStore, type TaskRef, VaultIndex, takeSnapshot } from '#store'
import type { Report } from '../report/reportData'
import { renderReportHtml } from '../report/reportHtml'
import { ReportModal } from './ReportModal'

vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  Platform: { isDesktopApp: false },
  debounce: (run: unknown) => run
}))
vi.mock('../report/pdf', () => ({ htmlToPdf: vi.fn(), canPrintPdf: () => false }))

/** The dialog without its page: what it shows and what it lets out. */
interface Inside {
  app: App
  day: string
  period: { from: string; next: string }
  saved: WeekSnapshot[]
  current: WeekSnapshot
  shown: string
  marks: Map<string, boolean>
  unsaved: Map<string, TaskRef>
  previewEl: unknown
  report: () => Report
  renderPreview: (report?: Report) => void
  redrawTasks: () => void
  syncExport: () => void
  close: () => void
  saveMark: (task: TaskRef) => void
  export: (format: 'html') => Promise<void>
}

describe('exporting a report', () => {
  let vault: FakeVault
  let index: VaultIndex
  let store: ProjectStore
  let root: Project
  let child: Project
  let modal: Inside

  const files = (): string[] => {
    const dir = vault.getAbstractFileByPath('Projects/总项目/_reports') as { children?: { path: string }[] } | null
    return (dir?.children ?? []).map(({ path }) => path)
  }
  /** Changes a note where neither the index nor the store hears of it. */
  const behind = (path: string, from: RegExp, to: string): void => {
    const read = vault.read.bind(vault)
    vi.spyOn(vault, 'read').mockImplementation(async (file) =>
      file.path === path ? (await read(file)).replace(from, to) : read(file)
    )
  }
  const taskRef = (): TaskRef => {
    const ref = index.task('t')
    if (!ref) throw new Error('no task')
    return ref
  }

  beforeEach(async () => {
    setLocale('zh')
    const made = makeFakeApp({ liveMetadataCache: true })
    vault = made.vault
    const app = made.app as unknown as App
    const settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app, () => settings, index)
    root = await store.createProject('总项目', 'Projects', {})
    child = await store.createProject('旧代号', 'Projects', { parentPath: root.filePath })
    const done = { status: 'done', progress: 100, completed: '2026-01-05' }
    await store.insertTask(child, makeTask({ id: 't', title: '公开完成', external: true, ...done }))
    const ref = index.projectRef(root.filePath)
    if (!ref) throw new Error('no project')
    modal = new ReportModal({ app, settings, store, index } as unknown as PMPlugin, ref) as unknown as Inside
    const snapshot = takeSnapshot(index, ref, '2026-01-10')
    Object.assign(modal, {
      app,
      day: snapshot.date,
      saved: [snapshot],
      current: snapshot,
      period: { from: '2026-01-04', next: '2026-01-17' },
      previewEl: { scrollIntoView: () => undefined },
      redrawTasks: () => undefined,
      syncExport: () => undefined,
      close: () => undefined,
      renderPreview: (report?: Report) => (modal.shown = renderReportHtml(report ?? modal.report()))
    })
    modal.renderPreview()
  })

  it('writes what the preview shows', async () => {
    await modal.export('html')
    expect(files()).toHaveLength(1)
    expect(vault.contentAt(files()[0])).toBe(modal.shown)
    expect(modal.shown).toContain('旧代号')
  })

  it('shows a project name changed on disk first, and never writes the old one', async () => {
    await store.updateProject(child, { parentPath: undefined })
    behind(child.filePath, /^title: .*$/m, 'title: 公开名称')
    await modal.export('html')
    expect(files()).toEqual([])
    expect(modal.shown).toContain('公开名称')
    await modal.export('html')
    const html = vault.contentAt(files()[0])
    expect(html).toBe(modal.shown)
    expect(html).not.toContain('旧代号')
    expect(html).toContain('公开完成')
  })

  it('leaves out a task called back on disk since the preview', async () => {
    behind(findTaskById(child, 't')?.filePath ?? '', /^external: true$/m, 'external: false')
    await modal.export('html')
    expect(files()).toEqual([])
    await modal.export('html')
    expect(vault.contentAt(files()[0])).not.toContain('公开完成')
  })

  it('names no project whose note cannot be read', async () => {
    const read = vault.read.bind(vault)
    vi.spyOn(vault, 'read').mockImplementation((file) =>
      file.path === child.filePath ? Promise.reject(new Error('EIO')) : read(file)
    )
    await modal.export('html')
    await modal.export('html')
    expect(vault.contentAt(files()[0])).not.toContain('旧代号')
  })

  it('writes nothing while a mark is on its way, or once one failed', async () => {
    let finish = (): void => undefined
    const update = vi
      .spyOn(store, 'updateTask')
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    modal.marks.set('t', false)
    modal.saveMark(taskRef())
    await modal.export('html')
    expect(files()).toEqual([])
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    finish()
    update.mockRejectedValueOnce(new Error('EIO'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    modal.saveMark(taskRef())
    await vi.waitFor(() => expect(modal.unsaved.size).toBe(1))
    await modal.export('html')
    expect(files()).toEqual([])
  })

  it('writes a mark to the project the task is in by now', async () => {
    const other = await store.createProject('别处', 'Projects', {})
    await store.moveTaskToProject(child, other, 't')
    modal.marks.set('t', false)
    modal.saveMark(taskRef())
    await vi.waitFor(() => expect(index.task('t')?.external).toBeFalsy())
    expect(modal.unsaved.size).toBe(0)
  })
})
