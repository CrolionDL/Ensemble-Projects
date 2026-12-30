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
  findTaskById,
  makeDefaultFilter,
  makeTask,
  setLocale
} from '@dotpm/core'
import type { MilestoneShow } from '../milestones'
import { GanttView, wheelAxis } from './GanttView'

const menus = vi.hoisted((): { title: string; run: () => void }[] => [])
const notices = vi.hoisted((): string[] => [])
vi.mock('#ui/ModalFactory', () => ({}))
vi.mock('../PMViewRouter', () => ({}))
vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  Notice: function (text: string) {
    notices.push(text)
  },
  Menu: class {
    setUseNativeMenu(): this {
      return this
    }
    addItem(build: (item: object) => void): this {
      const entry = { title: '', run: () => {} }
      const item = {
        setTitle: (title: string) => {
          entry.title = title
          return item
        },
        setIcon: () => item,
        onClick: (run: () => void) => {
          entry.run = run
          return item
        }
      }
      build(item)
      menus.push(entry)
      return this
    }
    showAtMouseEvent(): void {}
  }
}))

// Obsidian adds this to every node.
Object.assign(Node.prototype, {
  instanceOf(this: Node, type: new () => unknown): boolean {
    return this instanceof type
  }
})

const DAY = (day: number): string => `2026-01-${String(day).padStart(2, '0')}`
const found = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('not found')
  return value
}

it('keeps a wheel gesture to the way it started, unless it clearly turns', () => {
  const along = wheelAxis()
  const wheel = (deltaX: number, deltaY: number, timeStamp: number): string => along({ deltaX, deltaY, timeStamp })
  expect(wheel(1, 8, 0)).toBe('y')
  expect(wheel(4, 2, 16)).toBe('y')
  expect(wheel(40, 5, 32)).toBe('x')
  expect(wheel(2, 3, 48)).toBe('x')
  expect(wheel(2, 3, 400)).toBe('y')
})

describe('GanttView', () => {
  let settings: PMSettings
  let store: ProjectStore
  let index: VaultIndex
  let host: HTMLElement
  let undoStack: { undo: () => Promise<void>; redo: () => Promise<void> }[]
  let view: GanttView
  let plugin: PMPlugin

  const task = (id: string, from: number, to: number, over: Partial<Task> = {}): Task =>
    makeTask({ id, title: id, status: 'todo', start: DAY(from), due: DAY(to), ...over })
  const project = async (title: string, tasks: Task[], parent?: Project): Promise<Project> => {
    const created = await store.createProject(title, 'Projects', { parentPath: parent?.filePath })
    for (const entry of tasks) await store.insertTask(created, entry)
    return created
  }
  const show = (
    projects: Project[],
    sort: SortRule[] = [],
    table?: string,
    milestones?: MilestoneShow,
    parent?: Project
  ): void => {
    view = new GanttView(
      host,
      new ProjectScope({ kind: 'vault' }, projects, store, parent),
      plugin,
      () => {
        view.refresh()
        return Promise.resolve()
      },
      { filter: makeDefaultFilter(), text: '' },
      'day',
      { register: () => ({}), unregister: () => {} } as unknown as Scope,
      { table: { visible: [] }, gantt: { visible: [] }, kanban: { visible: [] } } as never,
      100,
      {},
      () => {},
      sort,
      { field: 'status', table },
      milestones
    )
    view.render()
  }
  const names = (selector: string): (string | null)[] =>
    [...host.querySelectorAll(selector)].map((el) => el.textContent)
  const group = (id: string): Element => found(host.querySelector(`.pm-gantt-bar-group[data-task-id="${id}"]`))
  const dot = (id: string, side: 'left' | 'right'): Element =>
    found(group(id).querySelectorAll('.pm-gantt-link-dot')[side === 'left' ? 0 : 1])
  const mouse = (el: Element, type: string, x = 0): void => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 0 }))
  }
  const drag = (from: Element, to: Element): void => {
    mouse(from, 'mousedown')
    mouse(to, 'mousemove', 50)
    mouse(to, 'mouseup', 50)
  }
  const deps = (owner: Project, id: string): string[] => found(findTaskById(owner, id)).dependencies

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 10, 12) })
    setLocale('zh')
    menus.length = 0
    notices.length = 0
    undoStack = []
    const app = makeFakeApp({ liveMetadataCache: true }).app as unknown as App
    settings = { ...structuredClone(DEFAULT_SETTINGS), autoSchedule: true }
    index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app, () => settings, index)
    plugin = {
      app,
      settings,
      index,
      store,
      pushUndo: (entry: (typeof undoStack)[number]) => undoStack.push(entry),
      saveSettings: () => Promise.resolve()
    } as unknown as PMPlugin
    host = activeDocument.body.createDiv()
  })
  afterEach(() => {
    view.destroy()
    activeDocument.body.empty()
    setLocale('en')
    vi.useRealTimers()
  })

  it('links by dragging from either side, onto a bar or a milestone', async () => {
    const p = await project('P', [task('a', 1, 3), task('b', 5, 6), task('m', 9, 9, { type: 'milestone', start: '' })])
    show([p])
    drag(dot('a', 'right'), group('b'))
    await vi.waitFor(() => expect(deps(p, 'b')).toEqual(['a']))
    drag(dot('m', 'left'), group('b'))
    await vi.waitFor(() => expect(deps(p, 'm')).toEqual(['b']))
    await vi.waitFor(() => expect(host.querySelectorAll('.pm-gantt-arrow')).toHaveLength(2))
    expect(activeDocument.querySelector('.pm-gantt-link-hint')).toBeNull()
  })

  it('says over the target why a link cannot be made, and makes none', async () => {
    const p = await project('P', [task('a', 1, 3), task('b', 5, 6, { dependencies: ['a'] })])
    show([p])
    mouse(dot('b', 'right'), 'mousedown')
    mouse(group('b'), 'mousemove', 50)
    expect(activeDocument.querySelector('.pm-gantt-link-hint')?.textContent).toBe('拖到后续任务上松开')
    mouse(group('a'), 'mousemove', 60)
    expect(activeDocument.querySelector('.pm-gantt-link-hint')?.textContent).toBe('该连接会形成依赖循环。')
    expect(group('a').classList.contains('pm-gantt-link-target--blocked')).toBe(true)
    mouse(group('a'), 'mouseup', 60)
    expect(notices).toEqual(['该连接会形成依赖循环。'])
    expect(deps(p, 'a')).toEqual([])
    expect(host.querySelector('.pm-gantt-link-line')).toBeNull()
  })

  it('still links by clicking one dot and then the other', async () => {
    const p = await project('P', [task('a', 1, 3), task('b', 5, 6)])
    show([p])
    mouse(dot('a', 'right'), 'click')
    mouse(dot('b', 'right'), 'click')
    expect(notices).toHaveLength(1)
    mouse(dot('b', 'left'), 'click')
    await vi.waitFor(() => expect(deps(p, 'b')).toEqual(['a']))
  })

  it('undoes a link together with the dates it moved, in other projects too', async () => {
    const p = await project('P', [task('a', 1, 10), task('b', 5, 6)])
    const q = await project('Q', [task('c', 7, 8, { dependencies: ['b'] })])
    show([p, q])
    drag(dot('a', 'right'), group('b'))
    await vi.waitFor(() => expect(undoStack).toHaveLength(1))
    expect(findTaskById(p, 'b')?.start).toBe(DAY(10))
    expect(findTaskById(q, 'c')?.start).toBe(DAY(11))

    await undoStack[0].undo()
    expect(deps(p, 'b')).toEqual([])
    expect([findTaskById(p, 'b')?.start, findTaskById(p, 'b')?.due]).toEqual([DAY(5), DAY(6)])
    expect([findTaskById(q, 'c')?.start, findTaskById(q, 'c')?.due]).toEqual([DAY(7), DAY(8)])

    await undoStack[0].redo()
    expect(deps(p, 'b')).toEqual(['a'])
    expect(findTaskById(p, 'b')?.start).toBe(DAY(10))
  })

  it('removes a dependency from its arrow, keeping the dates', async () => {
    const p = await project('P', [task('a', 1, 3), task('b', 5, 6, { dependencies: ['a'] })])
    show([p])
    mouse(found(host.querySelector('.pm-gantt-arrow-hit')), 'click')
    expect(menus.map((entry) => entry.title)).toEqual(['删除依赖：a → b'])
    menus[0].run()
    await vi.waitFor(() => expect(undoStack).toHaveLength(1))
    expect(deps(p, 'b')).toEqual([])
    expect(findTaskById(p, 'b')?.start).toBe(DAY(5))
    expect(host.querySelector('.pm-gantt-arrow')).toBeNull()
    await undoStack[0].undo()
    expect(deps(p, 'b')).toEqual(['a'])
  })

  const labels = (): string[] =>
    [...host.querySelectorAll<HTMLElement>('.pm-gantt-label-row[data-task-id], .pm-gantt-group-row')].map(
      (el) => found(el.querySelector('.pm-gantt-label-title, .pm-project-heading-title')).textContent ?? ''
    )

  it('heads each project with a row that folds its tasks and says what they come to', async () => {
    const root = await project('Root', [])
    const a = await project('A', [task('a1', 1, 3, { progress: 10 }), task('a2', 5, 8)], root)
    const b = await project('B', [task('b1', 2, 4, { dependencies: ['a1'] })], root)
    await project('Empty', [], root)
    show([root, a, b])
    expect(labels()).toEqual(['Root', 'A', 'a1', 'a2', 'B', 'b1'])
    expect([...host.querySelectorAll('.pm-project-heading-count')].map((el) => el.textContent)).toEqual([
      '3 个任务',
      '2 个任务',
      '1 个任务'
    ])
    expect(host.querySelector('.pm-gantt-group-bar')?.getAttribute('aria-label')).toContain(`${DAY(1)} → ${DAY(8)}`)
    for (const el of host.querySelectorAll('.pm-gantt-group-row .pm-gantt-label-progress')) {
      expect(el.textContent).toMatch(/^\d+%$/)
    }
    // The bar of b1 stands on the row its label does, headings counted.
    const top = (el: Element): number => Number(el.getAttribute('y'))
    const bars = [...host.querySelectorAll('.pm-gantt-group-band')].map(top).sort((x, y) => x - y)
    expect(bars[2] - bars[1]).toBe(3 * (bars[1] - bars[0]))
    expect(host.querySelectorAll('.pm-gantt-arrow')).toHaveLength(1)

    mouse(host.querySelectorAll('.pm-gantt-group-row')[1], 'click')
    await vi.waitFor(() => expect(labels()).toEqual(['Root', 'A', 'B', 'b1']))
    expect(settings.collapsedTasks[a.filePath]).toEqual([a.id])
    expect(host.querySelectorAll('.pm-gantt-group-bar')).toHaveLength(3)
    expect(host.querySelector('.pm-gantt-arrow')).toBeNull()
  })

  it('shows one project without a heading, even one folded among others', async () => {
    const p = await project('P', [task('a', 1, 3)])
    settings.collapsedTasks[p.filePath] = [p.id]
    show([p])
    expect(labels()).toEqual(['a'])
  })

  it('sorts by several rules, each level on its own, and then has no order to drag into', async () => {
    const p = await project('P', [
      task('late', 8, 9, { priority: 'low' }),
      task('early', 1, 2, { priority: 'low' }),
      task('none', 1, 1, { start: '', due: '', priority: 'low' }),
      task('high', 9, 9, { priority: 'high' })
    ])
    await store.insertTask(p, task('sub2', 5, 6), 'early')
    await store.insertTask(p, task('sub1', 3, 4), 'early')
    show([p])
    expect(labels()).toEqual(['late', 'early', 'sub2', 'sub1', 'none', 'high'])
    expect(host.querySelector<HTMLElement>('.pm-gantt-label-row')?.draggable).toBe(true)

    show(
      [p],
      [
        { key: 'priority', dir: 'asc' },
        { key: 'start', dir: 'asc' }
      ]
    )
    expect(labels().slice(-6)).toEqual(['high', 'early', 'sub1', 'sub2', 'late', 'none'])
    expect([...host.querySelectorAll<HTMLElement>('.pm-gantt-label-row')].at(-2)?.draggable).toBeFalsy()
    show([p], [{ key: 'start', dir: 'desc' }])
    expect(labels().slice(-6)).toEqual(['high', 'late', 'early', 'sub2', 'sub1', 'none'])
  })

  it('groups by a field instead of by project, or not at all', async () => {
    const a = await project('A', [task('a1', 1, 3), task('a2', 5, 8, { status: 'done' })])
    const b = await project('B', [task('b1', 2, 4)])
    await store.insertTask(a, task('sub', 1, 2, { status: 'done' }), 'a1')
    show([a, b], [{ key: 'start', dir: 'desc' }], 'status')
    expect(labels()).toEqual(['To Do', 'b1', 'a1', 'sub', 'Done', 'a2'])
    mouse(found(host.querySelector('.pm-gantt-group-row')), 'click')
    await vi.waitFor(() => expect(labels()).toEqual(['To Do', 'Done', 'a2']))

    host.empty()
    show([a, b], [{ key: 'start', dir: 'asc' }], 'none')
    expect(labels()).toEqual(['a1', 'sub', 'b1', 'a2'])
    expect(host.querySelector('.pm-gantt-group-row')).toBeNull()
  })

  it('points to a bar that has been scrolled out of view, and scrolls to it', async () => {
    const p = await project('P', [
      task('early', 1, 2),
      task('late', 27, 28),
      task('undated', 1, 1, { start: '', due: '' })
    ])
    show([p])
    const chart = found(host.querySelector<HTMLElement>('.pm-gantt-right'))
    Object.defineProperty(chart, 'clientWidth', { value: 100, configurable: true })
    const arrows = (): string[] => [...host.querySelectorAll('.pm-gantt-jump')].map((el) => el.className)
    const at = (x: number): void => {
      chart.scrollLeft = x
      chart.dispatchEvent(new Event('scroll'))
    }
    at(0)
    expect(arrows().every((cls) => cls.includes('--right'))).toBe(true)
    at(100000)
    expect(arrows()).toHaveLength(2)
    expect(arrows().every((cls) => cls.includes('--left'))).toBe(true)

    chart.scrollTo = ((to: ScrollToOptions) => at(to.left ?? 0)) as typeof chart.scrollTo
    host.querySelector<HTMLElement>('.pm-gantt-jump')?.click()
    expect(arrows()).toHaveLength(1)
    expect(host.querySelector('.pm-gantt-bar-group--found')?.getAttribute('data-task-id')).toBe('early')
  })

  describe('milestones', () => {
    const stone = (id: string, day: number): Task => task(id, day, day, { type: 'milestone', start: '' })
    const setUp = async (): Promise<[Project, Project]> => {
      const above = await project('Above', [task('top', 1, 3), stone('gate', 28)])
      return [above, await project('Child', [task('a', 5, 9), stone('mine', 12)], above)]
    }

    it('divide the timeline without a row, each project in its color', async () => {
      const [above, child] = await setUp()
      show([child], [], undefined, { own: 'lines', parents: 'lines' }, above)
      expect(names('.pm-gantt-label-title')).toEqual(['a'])
      expect(host.querySelectorAll('.pm-gantt-milestone-divider')).toHaveLength(2)
      expect(host.querySelectorAll('.pm-gantt-milestone-divider.pm-milestone--parent')).toHaveLength(1)
      const hits = [...host.querySelectorAll('.pm-gantt-milestone-divider-hit')]
      expect(hits).toHaveLength(2)
    })

    it('of the project above have rows that stay out of the heading, the order and links', async () => {
      const [above, child] = await setUp()
      const other = await project('Other', [task('b', 1, 2)])
      show([child, other], [], 'project', { own: 'rows', parents: 'rows' }, above)
      expect(names('.pm-gantt-label-title')).toEqual(['gate', 'a', 'mine', 'b'])
      expect(names('.pm-project-heading-count')).toEqual(['2 个任务', '1 个任务'])
      const row = found(host.querySelector<HTMLElement>('.pm-gantt-label-row.pm-milestone--parent'))
      expect(row.draggable).toBeFalsy()
      expect(host.querySelectorAll('.pm-gantt-label-dot--by-project')).toHaveLength(2)
      expect(host.querySelector('.pm-gantt-bar-group.pm-milestone--parent .pm-gantt-link-dot')).toBeNull()
    })

    it('of the project above stay out by default', async () => {
      const [above, child] = await setUp()
      show([child], [], undefined, undefined, above)
      expect(names('.pm-gantt-label-title')).toEqual(['a', 'mine'])
    })
  })
})
