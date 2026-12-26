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
  type Task,
  findTaskById,
  makeDefaultFilter,
  makeTask,
  setLocale
} from '@dotpm/core'
import { GanttView } from './GanttView'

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
  const show = (projects: Project[]): void => {
    view = new GanttView(
      host,
      new ProjectScope({ kind: 'vault' }, projects, store),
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
      () => {}
    )
    view.render()
  }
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
    expect(host.querySelector('.pm-gantt-group-bar title')?.textContent).toContain(`${DAY(1)} → ${DAY(8)}`)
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
})
