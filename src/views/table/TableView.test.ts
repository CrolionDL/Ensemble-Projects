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
  type TaskQuery,
  makeDefaultFilter,
  makeTask,
  setLocale
} from '@dotpm/core'
import { type TableContext, type TableState, getVisibleTaskIds, handleTableKeyDown, offsetsOf } from './TableRenderer'
import type { MilestoneShow } from '../milestones'
import { TableView } from './TableView'

const confirmed = vi.hoisted(() => vi.fn((): Promise<string[] | null> => Promise.resolve(null)))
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
    table?: string,
    query: Partial<TaskQuery> = {},
    lines: boolean | MilestoneShow = false,
    parent: Project | null = null
  ): void => {
    view = new TableView(
      host,
      new ProjectScope({ kind: 'vault' }, projects, store, parent),
      plugin,
      () => {
        view.refresh()
        return Promise.resolve()
      },
      { filter: makeDefaultFilter(), text, ...query },
      sort,
      () => {},
      { register: () => ({}), unregister: () => {} } as unknown as Scope,
      {},
      () => {},
      { field: 'status', table },
      typeof lines === 'object' ? lines : { own: lines ? 'lines' : 'rows', parents: 'hidden' }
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

  describe('milestones as lines', () => {
    const DUE: SortRule[] = [{ key: 'due', dir: 'asc' }]
    const stone = (id: string, due: string, over: Partial<Task> = {}): Task =>
      task(id, { type: 'milestone', due, ...over })
    const listed = (): string[] =>
      [...host.querySelectorAll('tbody tr.pm-table-row')].map((el) => {
        const line = el.querySelector('.pm-milestone-line-title')
        if (line) return `-- ${line.textContent}`
        return el.querySelector('.pm-project-heading-title, .pm-task-title-text')?.textContent ?? ''
      })
    const plan = (): Task[] => [
      task('late', { due: '2026-03-20' }),
      stone('gate', '2026-03-15'),
      task('undated'),
      task('same day', { due: '2026-03-15' }),
      task('early', {
        due: '2026-03-05',
        subtasks: [task('part', { due: '2026-03-30' }), stone('inner', '2026-03-10')]
      }),
      stone('someday', '')
    ]

    it('come after what is due by them, out of the tasks they were under', async () => {
      show([await project('A', plan())], '', DUE, undefined, {}, true)
      expect(listed()).toEqual(['early', 'part', '-- inner', 'same day', '-- gate', 'late', 'undated', 'someday'])
    })

    it('stand above their own day with the latest first', async () => {
      show([await project('A', plan())], '', [{ key: 'due', dir: 'desc' }], undefined, {}, true)
      expect(listed().slice(2)).toEqual(['late', '-- gate', 'same day', '-- inner', 'early', 'part'])
    })

    it('are no rows to select, reach by key or have counted out of their project', async () => {
      const a = await project('A', [task('a', { due: '2026-03-01' }), stone('gate', '2026-03-15')])
      const b = await project('B', [stone('only', '2026-04-01')])
      show([a, b], '', DUE, undefined, {}, true)
      expect(listed()).toEqual(['A', 'a', '-- gate', 'B', '-- only'])
      expect(host.querySelector('.pm-project-heading-count')?.textContent).toBe('2 个任务')
      const state = (view as unknown as { state: TableState }).state
      expect(getVisibleTaskIds(state)).toEqual(['a'])
      host.querySelector<HTMLInputElement>('.pm-select-all-checkbox')?.click()
      expect([...state.selectedTaskIds]).toEqual(['a'])
      expect(host.querySelectorAll('.pm-milestone-line input')).toHaveLength(0)
    })

    it('name their project where no heading does', async () => {
      const a = await project('A', [task('a', { due: '2026-03-01' }), stone('gate', '2026-03-15')])
      const b = await project('B', [task('b', { due: '2026-03-20' })])
      show([a, b], '', DUE, 'none', {}, true)
      expect(listed()).toEqual(['a', '-- gate', 'b'])
      const notes = [...host.querySelectorAll('.pm-milestone-line-note')].map((el) => el.textContent)
      expect(notes.at(-1)).toBe('A')
    })

    it('stay while a filter picks tasks, but not in a project it empties', async () => {
      const a = await project('A', [
        task('mine', { due: '2026-03-01', assignees: ['Ann'] }),
        task('other', { due: '2026-03-02' }),
        stone('gate', '2026-03-15')
      ])
      const b = await project('B', [task('b'), stone('elsewhere', '2026-03-20')])
      const filter = { ...makeDefaultFilter(), conditions: [{ field: 'assignee', op: 'any' as const, value: ['Ann'] }] }
      show([a, b], '', DUE, undefined, { filter }, true)
      expect(listed()).toEqual(['A', 'mine', '-- gate'])
    })

    it('are rows under another sort or group, and while searching', async () => {
      const a = await project('A', plan())
      show([a], '', [{ key: 'title', dir: 'asc' }], undefined, {}, true)
      expect(listed()).toContain('gate')
      view.destroy()
      host.empty()
      show([a], '', DUE, 'status', {}, true)
      expect(listed()).toContain('gate')
      view.destroy()
      host.empty()
      show([a], 'gate', DUE, undefined, {}, true)
      expect(listed()).toEqual(['gate'])
    })
  })

  describe('milestones of the project above', () => {
    const DUE: SortRule[] = [{ key: 'due', dir: 'asc' }]
    const parentAndChild = async (): Promise<[Project, Project]> => {
      const above = await project('Above', [
        task('top', { due: '2026-03-01', subtasks: [task('gate', { type: 'milestone', due: '2026-03-15' })] })
      ])
      const child = await project(
        'Child',
        [
          task('early', { due: '2026-03-10' }),
          task('late', { due: '2026-03-20' }),
          task('mine', { type: 'milestone', due: '2026-03-12' })
        ],
        above
      )
      return [above, child]
    }
    const parentRows = (): string[] =>
      [...host.querySelectorAll('tbody .pm-milestone--parent')].map(
        (el) => el.querySelector('.pm-milestone-line-title, .pm-task-title-text')?.textContent ?? ''
      )

    it('are lines of their own color with the name of their project, whatever its own do', async () => {
      const [above, child] = await parentAndChild()
      show([child], '', DUE, undefined, {}, { own: 'rows', parents: 'lines' }, above)
      const lines = [...host.querySelectorAll('.pm-milestone-line')]
      expect(lines).toHaveLength(1)
      expect(parentRows()).toEqual(['gate'])
      expect([...lines[0].querySelectorAll('.pm-milestone-line-note')].at(-1)?.textContent).toBe('Above')
      expect(rows().filter(Boolean)).toEqual(['early', 'mine', 'late'])
    })

    it('show while its own are hidden, but are neither counted nor picked with the rest', async () => {
      const [above, child] = await parentAndChild()
      const other = await project('Other', [task('b')])
      show([child, other], '', DUE, 'project', { hideMilestones: true }, { own: 'hidden', parents: 'rows' }, above)
      expect(rows()).toEqual(['Child', 'early', 'gate', 'late', 'Other', 'b'])
      expect(host.querySelector('.pm-project-heading-count')?.textContent).toBe('2 个任务')
      expect(host.querySelectorAll('.pm-milestone--parent input[type="checkbox"]')).toHaveLength(0)
      host.querySelector<HTMLInputElement>('.pm-select-all-checkbox')?.click()
      const { state } = view as unknown as { state: TableState }
      expect([...state.selectedTaskIds]).toEqual(['early', 'late', 'b'])
    })

    it('are not listed twice with that project in view, and still go by themselves', async () => {
      const [above, child] = await parentAndChild()
      show([above, child], '', DUE, 'none', {}, { own: 'rows', parents: 'lines' }, above)
      expect(parentRows().filter((title) => title === 'gate')).toHaveLength(1)
      expect(host.querySelectorAll('.pm-milestone-line')).toHaveLength(1)
    })
  })

  it('leaves out hidden milestones and moves what was under them up', async () => {
    const under = task('gate', { type: 'milestone', subtasks: [task('child')] })
    const a = await project('A', [task('top', { subtasks: [under] }), task('m', { type: 'milestone' })])
    settings.collapsedTasks[a.filePath] = ['gate']
    show([a], '', undefined, undefined, { hideMilestones: true })
    expect(rows()).toEqual(['top', 'child'])
    expect(host.querySelector<HTMLElement>('[data-task-id="child"]')?.style.getPropertyValue('--depth')).toBe('1')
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
      confirmed.mockReset().mockResolvedValue(null)
      made = await project('P', [task('一'), task('二'), task('三')])
      show([made])
    })

    it('asks first, and a no deletes nothing', async () => {
      state().selectedTaskId = '二'
      await press('Delete')
      expect(confirmed).toHaveBeenCalledTimes(1)
      expect(made.tasks).toHaveLength(3)
      confirmed.mockResolvedValue([])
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
