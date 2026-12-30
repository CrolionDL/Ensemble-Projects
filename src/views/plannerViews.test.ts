// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import type { App, Plugin } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { ProjectScope, ProjectStore, VaultIndex } from '#store'
import { makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type Task,
  Temporal,
  findTaskById,
  makeDefaultFilter,
  makeTask,
  setLocale,
  today
} from '@dotpm/core'
import { CalendarView } from './CalendarView'
import type { MilestoneShow } from './milestones'
import { MatrixView } from './MatrixView'

vi.mock('#ui/ModalFactory', () => ({}))
vi.mock('./PMViewRouter', () => ({}))

Object.assign(Node.prototype, {
  instanceOf(this: Node, type: new () => unknown): boolean {
    return this instanceof type
  }
})

const found = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('not found')
  return value
}
const ahead = (days: number): string => today().add({ days }).toString()
const WIDTH = 700

describe('planner views', () => {
  let settings: PMSettings
  let store: ProjectStore
  let plugin: PMPlugin
  let host: HTMLElement
  let project: Project
  let undoStack: { undo: () => Promise<void>; redo: () => Promise<void> }[]

  const add = async (...tasks: Partial<Task>[]): Promise<void> => {
    for (const task of tasks) await store.insertTask(project, makeTask({ status: 'todo', title: task.id, ...task }))
  }
  const scope = (): ProjectScope => new ProjectScope({ kind: 'vault' }, [project], store)
  const query = { filter: makeDefaultFilter(), text: '' }
  const get = (id: string): Task => found(findTaskById(project, id))
  const drag = (from: Element, to: Element, x = 0): void => {
    const fire = (el: Element, type: string): void => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x })
      el.dispatchEvent(event)
    }
    fire(from, 'dragstart')
    fire(to, 'dragover')
    fire(to, 'drop')
    fire(from, 'dragend')
  }

  beforeEach(async () => {
    setLocale('en')
    settings = structuredClone(DEFAULT_SETTINGS)
    const app = makeFakeApp({ liveMetadataCache: true }).app as unknown as App
    const index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app, () => settings, index)
    undoStack = []
    plugin = {
      app,
      settings,
      store,
      index,
      pushUndo: (entry: (typeof undoStack)[number]) => undoStack.push(entry),
      saveSettings: () => Promise.resolve()
    } as unknown as PMPlugin
    project = await store.createProject('Alpha', 'Projects')
    host = document.body.createDiv()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: WIDTH } as DOMRect)
  })

  afterEach(() => {
    host.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('milestones in the calendar', () => {
    const show = (own: MilestoneShow['own'], parents: MilestoneShow['parents'], above: Project): void => {
      new CalendarView(
        host,
        new ProjectScope({ kind: 'vault' }, [project], store, above),
        plugin,
        () => Promise.resolve(),
        query,
        {},
        () => {},
        () => {},
        today(),
        null,
        { own, parents }
      ).render()
    }
    const count = (selector: string): number => host.querySelectorAll(selector).length

    it('are lines at the end of their day or tasks on it, those of the project above in their color', async () => {
      const above = await store.createProject('Above', 'Projects')
      const stone = (id: string): Task => makeTask({ id, title: id, type: 'milestone', status: 'todo', due: ahead(0) })
      await store.insertTask(above, stone('gate'))
      await store.insertTask(project, stone('mine'))

      show('lines', 'lines', above)
      expect(count('.pm-calendar-divider')).toBe(2)
      expect(count('.pm-calendar-divider.pm-milestone--parent')).toBe(1)
      expect(count('.pm-calendar-task')).toBe(0)
      expect(host.querySelector('.pm-calendar-divider-name')?.textContent).toBe('mine+1')

      show('hidden', 'rows', above)
      expect(count('.pm-calendar-divider')).toBe(0)
      const chip = found(host.querySelector<HTMLElement>('.pm-calendar-task.pm-milestone--parent'))
      expect(chip.dataset.taskId).toBe('gate')
      expect(chip.draggable).toBeFalsy()

      show('rows', 'hidden', above)
      expect(count('.pm-milestone--parent')).toBe(0)
      expect(count('.pm-calendar-task')).toBe(1)
    })
  })

  describe('CalendarView', () => {
    let added: Partial<Task>[]
    beforeEach(() => (added = []))
    const show = (): CalendarView => {
      const view = new CalendarView(
        host,
        scope(),
        plugin,
        () => {
          view.render()
          return Promise.resolve()
        },
        query,
        {},
        (defaults) => added.push(defaults),
        () => {},
        Temporal.PlainDate.from('2026-01-14')
      )
      view.render()
      return view
    }
    const chip = (id: string): HTMLElement => found(host.querySelector<HTMLElement>(`[data-task-id="${id}"]`))
    const day = (date: string): HTMLElement => found(host.querySelector<HTMLElement>(`[data-date="${date}"]`))

    it('sets the due date of a task dropped on another day, and undoes it', async () => {
      await add({ id: 'A', start: '2026-01-05', due: '2026-01-13' })
      show()
      // The third column of the week: Wednesday.
      drag(chip('A'), day('2026-01-14'), 250)
      await vi.waitFor(() => expect(undoStack).toHaveLength(1))
      expect(get('A')).toMatchObject({ start: '2026-01-05', due: '2026-01-14' })
      await undoStack[0].undo()
      expect(get('A').due).toBe('2026-01-13')
    })

    it('moves both dates while whole durations show', async () => {
      settings.calendarSpans = true
      await add({ id: 'A', start: '2026-01-12', due: '2026-01-14' })
      show()
      // Taken by its last day, a Wednesday, and dropped there a week later.
      drag(chip('A'), day('2026-01-21'), 250)
      await vi.waitFor(() => expect(undoStack).toHaveLength(1))
      expect(get('A')).toMatchObject({ start: '2026-01-19', due: '2026-01-21' })
    })

    it('keeps open tasks without a date at the side', async () => {
      await add(
        { id: 'loose', due: '' },
        { id: 'finished', due: '', status: 'done' },
        { id: 'dated', due: '2026-01-14' }
      )
      await store.insertTask(project, makeTask({ id: 'under', title: 'under', due: '' }), 'dated')
      show()
      const tray = found(host.querySelector('.pm-calendar-tray'))
      expect([...tray.querySelectorAll<HTMLElement>('[data-task-id]')].map((el) => el.dataset.taskId)).toEqual([
        'loose'
      ])
    })

    it('counts what a day leaves out, and starts a task on the day clicked', async () => {
      await add(...['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, due: '2026-01-14' })))
      show()
      expect(host.querySelector('.pm-calendar-more')?.textContent).toContain('3')
      day('2026-01-20').click()
      expect(added).toEqual([{ start: '2026-01-20', due: '2026-01-20' }])
    })
  })

  describe('CalendarView over several months', () => {
    it('shows the days around each month, and lights every part of a task', async () => {
      Object.assign(settings, { calendarScale: 'months', calendarGrid: '3x1', calendarSpans: true })
      await add({ id: 'long', start: '2026-01-28', due: '2026-02-03' }, { id: 'other', due: '2026-01-30' })
      new CalendarView(
        host,
        scope(),
        plugin,
        () => Promise.resolve(),
        query,
        {},
        () => {},
        () => {},
        Temporal.PlainDate.from('2026-01-14')
      ).render()
      expect(host.querySelectorAll('.pm-calendar-month')).toHaveLength(3)
      expect(host.querySelectorAll('[data-date="2026-02-01"]')).toHaveLength(2)
      expect(host.querySelectorAll('.pm-calendar-day--outside[data-date="2026-02-01"]')).toHaveLength(1)
      const parts = [...host.querySelectorAll<HTMLElement>('[data-task-id="long"]')]
      expect(parts.length).toBeGreaterThan(2)
      parts[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      expect(parts.every((el) => el.hasClass('pm-calendar-task--lit'))).toBe(true)
      expect(host.querySelector('[data-task-id="other"]')?.className).not.toContain('--lit')
    })
  })

  it('leaves out weekends in the calendar, and says which tasks go with them', async () => {
    settings.calendarScale = 'week'
    await add({ id: 'sat', due: '2026-01-17' }, { id: 'wed', due: '2026-01-14' })
    const showAll = vi.fn<() => void>()
    new CalendarView(
      host,
      scope(),
      plugin,
      () => Promise.resolve(),
      query,
      {},
      () => {},
      () => {},
      Temporal.PlainDate.from('2026-01-14'),
      { days: { weekends: true }, open: () => {}, showAll }
    ).render()
    expect(host.querySelectorAll('.pm-calendar-weekdays span')).toHaveLength(5)
    expect(host.querySelector('[data-task-id="sat"]')).toBeNull()
    expect(host.querySelector('[data-task-id="wed"]')).not.toBeNull()
    expect(host.querySelector('.pm-calendar-left-out')?.textContent).toContain('1')
    found(host.querySelector<HTMLElement>('.pm-calendar-left-out button')).click()
    expect(showAll).toHaveBeenCalledOnce()
  })

  describe('MatrixView', () => {
    const show = (fields = {}): void => {
      const view = new MatrixView(
        host,
        scope(),
        plugin,
        () => {
          view.render()
          return Promise.resolve()
        },
        query,
        fields
      )
      view.render()
    }
    const box = (quadrant: string): HTMLElement => found(host.querySelector<HTMLElement>(`.pm-matrix-box--${quadrant}`))
    const cards = (quadrant: string): (string | undefined)[] =>
      [...box(quadrant).querySelectorAll<HTMLElement>('.pm-matrix-card')].map((el) => el.dataset.taskId)
    const card = (id: string): HTMLElement =>
      found(host.querySelector<HTMLElement>(`.pm-matrix-card[data-task-id="${id}"]`))

    beforeEach(async () => {
      await add(
        { id: 'late', priority: 'high', due: ahead(-2) },
        { id: 'far', priority: 'critical', due: ahead(30) },
        { id: 'soon', priority: 'medium', due: ahead(3) },
        { id: 'loose', priority: 'low', due: '' },
        { id: 'over', priority: 'critical', due: ahead(0), status: 'done' }
      )
    })

    it('places open tasks by priority and due date', () => {
      show()
      expect(['do', 'plan', 'quick', 'later'].map(cards)).toEqual([['late'], ['far'], ['soon'], ['loose']])
    })

    it('changes the priority of a card dragged up, and undoes it', async () => {
      show()
      drag(card('soon'), box('do'))
      await vi.waitFor(() => expect(undoStack).toHaveLength(1))
      expect(get('soon')).toMatchObject({ priority: 'high', due: ahead(3) })
      await undoStack[0].undo()
      expect(get('soon').priority).toBe('medium')
    })

    it('shows the fields asked for', () => {
      show({ matrix: { visible: ['progress'] } })
      expect(card('late').querySelector('.pm-matrix-card-foot')?.textContent).toBe('')
      show({ matrix: { visible: ['status'] } })
      expect(card('late').querySelector('.pm-matrix-card-foot')?.textContent).not.toBe('')
    })

    it('takes no card from the side', () => {
      show()
      drag(card('soon'), box('later'))
      drag(card('soon'), box('plan'))
      expect(undoStack).toHaveLength(0)
      expect(get('soon')).toMatchObject({ priority: 'medium', due: ahead(3) })
    })
  })
})
