// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import type { App, Plugin, Scope } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { ProjectScope, ProjectStore, VaultIndex } from '#store'
import { makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type SortRule,
  type Task,
  makeDefaultFilter,
  makeTask,
  setLocale
} from '@dotpm/core'
import { type TableContext, type TableState, getVisibleTaskIds, handleTableKeyDown, offsetsOf } from './TableRenderer'
import { TableView } from './TableView'

const confirmed = vi.hoisted(() => vi.fn(() => Promise.resolve(false)))
vi.mock('#ui/ModalFactory', () => ({}))
vi.mock('#ui/confirmDelete', () => ({ confirmDeleteTasks: confirmed }))
vi.mock('./BulkActionBar', () => ({ renderBulkActionBar: () => {} }))
vi.mock('../PMViewRouter', () => ({ clickTarget: () => false }))

Object.assign(Node.prototype, {
  instanceOf(this: Node, type: new () => unknown): boolean {
    return this instanceof type
  }
})

describe('TableView', () => {
  let settings: PMSettings
  let store: ProjectStore
  let host: HTMLElement
  let view: TableView
  let plugin: PMPlugin
  const opened = vi.fn(() => Promise.resolve())

  const task = (id: string, over: Partial<Task> = {}): Task => makeTask({ id, title: id, status: 'todo', ...over })
  const project = async (title: string, tasks: Task[], parent?: Project): Promise<Project> => {
    const created = await store.createProject(title, 'Projects', { parentPath: parent?.filePath })
    for (const entry of tasks) await store.insertTask(created, entry)
    return created
  }
  const show = (
    projects: Project[],
    text = '',
    sort: SortRule[] = [{ key: 'title', dir: 'asc' }],
    table?: string
  ): void => {
    view = new TableView(
      host,
      new ProjectScope({ kind: 'vault' }, projects, store),
      plugin,
      () => {
        view.refresh()
        return Promise.resolve()
      },
      { filter: makeDefaultFilter(), text },
      sort,
      () => {},
      { register: () => ({}), unregister: () => {} } as unknown as Scope,
      {},
      () => {},
      { field: 'status', table }
    )
    view.render()
  }
  const rows = (): string[] =>
    [...host.querySelectorAll('tbody tr.pm-table-row')].map(
      (el) => el.querySelector('.pm-project-heading-title, .pm-task-title-text')?.textContent ?? ''
    )
  const heading = (at: number): HTMLElement => host.querySelectorAll<HTMLElement>('.pm-table-heading-row')[at]

  beforeEach(() => {
    setLocale('zh')
    Object.defineProperty(activeDocument, 'fonts', { value: { ready: Promise.resolve() }, configurable: true })
    opened.mockClear()
    const app = makeFakeApp({ liveMetadataCache: true }).app as unknown as App
    settings = structuredClone(DEFAULT_SETTINGS)
    const index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app, () => settings, index)
    plugin = {
      app,
      settings,
      index,
      store,
      router: { openProjectLink: opened },
      saveSettings: () => Promise.resolve()
    } as unknown as PMPlugin
    host = activeDocument.body.createDiv()
  })
  afterEach(() => {
    view.destroy()
    activeDocument.body.empty()
    setLocale('en')
  })

  it('heads each project with a row that folds its tasks, sub-projects under their parent', async () => {
    const root = await project('Root', [task('r')])
    const a = await project('A', [task('a2'), task('a1', { subtasks: [task('a1x')] })], root)
    const b = await project('B', [task('b')], root)
    await project('Empty', [], root)
    show([root, a, b])
    expect(rows()).toEqual(['Root', 'r', 'A', 'a1', 'a1x', 'a2', 'B', 'b'])
    expect(host.querySelector('.pm-project-heading-count')?.textContent).toBe('5 个任务')
    const cells = [...host.querySelectorAll('tbody tr.pm-table-row')].map((el) => el.children.length)
    expect(new Set(cells)).toEqual(new Set([host.querySelectorAll('thead th').length]))

    heading(1).click()
    await vi.waitFor(() => expect(rows()).toEqual(['Root', 'r', 'A', 'B', 'b']))
    expect(settings.collapsedTasks[a.filePath]).toEqual([a.id])
    heading(0).click()
    await vi.waitFor(() => expect(rows()).toEqual(['Root']))
    heading(0).click()
    await vi.waitFor(() => expect(rows()).toEqual(['Root', 'r', 'A', 'B', 'b']))
  })

  it('opens the project from its name without folding it', async () => {
    const a = await project('A', [task('a')])
    show([a, await project('B', [task('b')])])
    heading(0).querySelector<HTMLElement>('.pm-project-heading-title')?.click()
    expect(opened).toHaveBeenCalledWith(a.filePath, false)
    expect(rows()).toEqual(['A', 'a', 'B', 'b'])
  })

  it('counts a folded subtask, and lists only matches while searching', async () => {
    const a = await project('A', [task('one', { subtasks: [task('two')] })])
    settings.collapsedTasks[a.filePath] = ['one']
    const b = await project('B', [task('three')])
    show([a, b])
    expect(rows()).toEqual(['A', 'one', 'B', 'three'])
    expect(host.querySelector('.pm-project-heading-count')?.textContent).toBe('2 个任务')
    view.destroy()
    show([a, b], 'two')
    expect(rows()).toEqual(['A', 'two'])
  })

  it('leaves headings out of the selection', async () => {
    show([await project('A', [task('a')]), await project('B', [task('b')])])
    const state = (view as unknown as { state: Parameters<typeof getVisibleTaskIds>[0] }).state
    expect(getVisibleTaskIds(state)).toEqual(['a', 'b'])
    host.querySelector<HTMLInputElement>('.pm-select-all-checkbox')?.click()
    expect([...state.selectedTaskIds]).toEqual(['a', 'b'])
  })

  it('shows one project without a heading, even one folded among others', async () => {
    const a = await project('A', [task('a')])
    settings.collapsedTasks[a.filePath] = [a.id]
    show([a])
    expect(rows()).toEqual(['a'])
  })

  it('selects all of a heading, the folded ones too, and shows when only some are', async () => {
    const root = await project('Root', [task('r')])
    const a = await project('A', [task('a1', { subtasks: [task('a2')] })], root)
    settings.collapsedTasks[a.filePath] = [a.id]
    show([root, a])
    const { state } = view as unknown as { state: Parameters<typeof getVisibleTaskIds>[0] }
    const box = (at: number) => heading(at).querySelector<HTMLInputElement>('.pm-select-checkbox')
    box(1)?.click()
    expect([...state.selectedTaskIds].sort()).toEqual(['a1', 'a2'])
    expect([box(0)?.checked, box(0)?.indeterminate, box(1)?.checked]).toEqual([false, true, true])
    box(0)?.click()
    expect([...state.selectedTaskIds].sort()).toEqual(['a1', 'a2', 'r'])
    expect(rows()).toEqual(['Root', 'r', 'A'])
  })

  it('marks milestones before their name, beside the toggle where there is one', async () => {
    const plain = task('a', { type: 'milestone' })
    const key = task('b', { type: 'milestone', keyMilestone: true, subtasks: [task('c')] })
    show([await project('Alpha', [plain, key, task('d')])])
    const cells = [...host.querySelectorAll('.pm-table-cell-title')]
    expect(cells.map((cell) => cell.querySelectorAll('.pm-milestone-mark').length)).toEqual([1, 1, 0, 0])
    expect(cells[0].querySelector('.pm-table-fold .pm-milestone-mark')).not.toBeNull()
    expect(cells[1].querySelector('.pm-table-title-inner > .pm-milestone-mark--key')).not.toBeNull()
    expect(host.querySelector('.pm-table-cell-title .pm-chip')).toBeNull()
  })

  it('groups by a value across projects, subtasks with their parent, and folds it', async () => {
    const a = await project('A', [task('one', { status: 'done', subtasks: [task('two')] })])
    const b = await project('B', [task('three'), task('four', { status: 'done' })])
    show([a, b], '', undefined, 'status')
    const names = [...host.querySelectorAll('.pm-project-heading-title')].map((el) => el.textContent)
    expect(rows()).toEqual([names[0], 'three', names[1], 'four', 'one', 'two'])
    expect(host.querySelector('tr[data-task-id="four"] .pm-chip--sm')?.textContent).toBe('B')
    heading(1).click()
    await vi.waitFor(() => expect(rows()).toEqual([names[0], 'three', names[1]]))
  })

  it('asks for the same rows again at the end of a table whose rows differ in height', async () => {
    show([
      await project(
        'A',
        Array.from({ length: 90 }, (_, i) => task(`t${String(i).padStart(2, '0')}`))
      )
    ])
    const { state } = view as unknown as { state: Parameters<typeof offsetsOf>[0] }
    const height = (el: HTMLElement): number => (Number(el.dataset.taskId?.slice(1)) % 3 === 0 ? 96 : 34)
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return { height: height(this) } as DOMRect
    })
    const wrapper = host.querySelector<HTMLElement>('.pm-table-wrapper')
    if (!wrapper) throw new Error('no table')
    // Down through all of it once, then at the very end twice.
    for (let top = 0; top < 6000; top += 300) {
      wrapper.scrollTop = top
      state.renderWindow?.()
    }
    const end = offsetsOf(state)[90]
    expect(end).toBeCloseTo(30 * 96 + 60 * 34, 0)
    wrapper.scrollTop = end - 600
    state.renderWindow?.()
    const window = [state.windowStart, state.windowEnd]
    state.renderWindow?.()
    expect([state.windowStart, state.windowEnd, offsetsOf(state)[90]]).toEqual([...window, end])
    spy.mockRestore()
  })

  describe('deleting with the keyboard', () => {
    type Keys = { state: TableState; makeTableContext(): TableContext }
    const press = async (key: string, init: KeyboardEventInit = {}): Promise<void> => {
      const { makeTableContext } = view as unknown as Keys
      handleTableKeyDown(new KeyboardEvent('keydown', { key, ...init }), makeTableContext.call(view))
      await new Promise((resolve) => setTimeout(resolve))
    }
    const state = (): TableState => (view as unknown as Keys).state
    let made: Project

    beforeEach(async () => {
      confirmed.mockReset().mockResolvedValue(false)
      made = await project('P', [task('一'), task('二'), task('三')])
      show([made])
    })

    it('asks first, and a no deletes nothing', async () => {
      state().selectedTaskId = '二'
      await press('Delete')
      expect(confirmed).toHaveBeenCalledTimes(1)
      expect(made.tasks).toHaveLength(3)
      confirmed.mockResolvedValue(true)
      await press('Delete')
      expect(made.tasks.map(({ id }) => id)).toEqual(['一', '三'])
      expect(state().selectedTaskId).not.toBeNull()
    })

    it('forgets the picked row once it is no longer listed', async () => {
      state().selectedTaskId = '二'
      show([made], '一')
      state().selectedTaskId = '二'
      view.refresh()
      expect(state().selectedTaskId).toBeNull()
      await press('Delete')
      expect(confirmed).not.toHaveBeenCalled()
      expect(made.tasks).toHaveLength(3)
    })

    describe('renaming with F2', () => {
      const field = (): HTMLInputElement | null => host.querySelector<HTMLInputElement>('.pm-inline-edit')
      const type = (key: string, init: KeyboardEventInit = {}): void => {
        field()?.dispatchEvent(new KeyboardEvent('keydown', { key, ...init }))
      }

      it('puts the picked row up for it, and Escape leaves the name as it was', async () => {
        await press('F2')
        expect(field()).toBeNull()
        state().selectedTaskId = '二'
        await press('F2')
        const input = field()
        if (!input) throw new Error('no field')
        expect(input.value).toBe('二')
        input.value = '改过'
        input.focus()
        // The page hears the key as well, and must not leave the field, which would save it.
        await press('Escape')
        expect(field()).toBe(input)
        type('Escape')
        expect(field()).toBeNull()
        expect(made.tasks.map(({ title }) => title)).toEqual(['一', '二', '三'])
      })

      it('leaves Enter and Escape to an input method while it composes, and saves on Enter', async () => {
        state().selectedTaskId = '二'
        await press('F2')
        const input = field()
        if (!input) throw new Error('no field')
        input.value = '新名称'
        type('Enter', { isComposing: true })
        type('Escape', { isComposing: true })
        expect(field()).toBe(input)
        type('Enter')
        await vi.waitFor(() => expect(made.tasks[1].title).toBe('新名称'))
        expect(made.tasks[1].id).toBe('二')
      })
    })

    it('ignores a key held down, or meant for a field', async () => {
      state().selectedTaskId = '二'
      await press('Delete', { repeat: true })
      const field = activeDocument.body.appendChild(activeDocument.createElement('input'))
      field.focus()
      await press('Backspace')
      const panel = activeDocument.body.appendChild(activeDocument.createElement('button'))
      panel.focus()
      await press('Backspace')
      field.remove()
      panel.remove()
      expect(confirmed).not.toHaveBeenCalled()
    })
  })
})
