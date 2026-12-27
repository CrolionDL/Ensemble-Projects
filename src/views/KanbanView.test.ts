// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import type { App } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { ProjectScope, ProjectStore } from '#store'
import { makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  makeDefaultFilter,
  makeDefaultGroup,
  makeTask,
  setLocale
} from '@dotpm/core'
import { KanbanView } from './KanbanView'

vi.mock('#ui/ModalFactory', () => ({}))
vi.mock('./PMViewRouter', () => ({}))

Object.assign(Node.prototype, {
  instanceOf(this: Node, type: new () => unknown): boolean {
    return this instanceof type
  }
})

describe('the board over several projects', () => {
  let store: ProjectStore
  let host: HTMLElement
  let own: Project
  let other: Project
  const settings: PMSettings = { ...DEFAULT_SETTINGS }
  const accepted = { id: 'accepted', label: '验收通过', color: '#0a0', icon: '', complete: true }

  const at = (selector: string): HTMLElement => {
    const el = host.querySelector<HTMLElement>(selector)
    if (!el) throw new Error(`no ${selector}`)
    return el
  }
  /** Drops the card of a title on a column, as far as the column lets it. */
  const drag = async (title: string, column: string): Promise<HTMLElement> => {
    const card = [...host.querySelectorAll<HTMLElement>('.pm-kanban-card')].find((el) => el.textContent.includes(title))
    if (!card) throw new Error('no card')
    const id = [...own.tasks, ...other.tasks].find((task) => task.title === title)?.id ?? ''
    const fire = (el: Element, type: string): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, {
        clientY: 0,
        dataTransfer: { setData: () => undefined, getData: () => id, effectAllowed: '' }
      })
      el.dispatchEvent(event)
      return event
    }
    fire(card, 'dragstart')
    await new Promise((resolve) => setTimeout(resolve, 5))
    const to = at(`.pm-kanban-col[data-column="${column}"]`)
    const cards = at(`.pm-kanban-cards[data-column="${column}"]`)
    fire(cards, 'dragover')
    fire(cards, 'drop')
    await new Promise((resolve) => setTimeout(resolve, 20))
    return to
  }

  beforeEach(async () => {
    setLocale('zh')
    const { app } = makeFakeApp({ liveMetadataCache: true })
    store = new ProjectStore(app as unknown as App, () => settings)
    own = await store.createProject('甲', 'P', { config: { statuses: [...settings.statuses, accepted] } })
    other = await store.createProject('乙', 'P')
    await store.insertTask(own, makeTask({ id: 'x', title: '甲任务', status: 'todo' }))
    await store.insertTask(other, makeTask({ id: 'y', title: '乙任务', status: 'todo' }))
    host = activeDocument.body.createDiv()
    const plugin = { app, settings, store, index: { resolvePerson: () => null } } as unknown as PMPlugin
    const scope = new ProjectScope({ kind: 'vault' }, [own, other], store)
    new KanbanView(
      host,
      scope,
      plugin,
      () => Promise.resolve(),
      { filter: makeDefaultFilter(), text: '' },
      [],
      makeDefaultGroup(),
      {},
      () => undefined
    ).render()
  })
  afterEach(() => {
    activeDocument.body.empty()
    setLocale('en')
  })

  it('takes a card into a column its project has', async () => {
    const column = await drag('甲任务', 'accepted')
    expect(column.dataset.refusal).toBeUndefined()
    expect(own.tasks[0]).toMatchObject({ status: 'accepted' })
    expect(own.tasks[0].completed).not.toBe('')
  })

  it('says on a column its project does not have why the card stays out, and writes nothing', async () => {
    const column = await drag('乙任务', 'accepted')
    expect(column.dataset.refusal).toBeTruthy()
    expect(other.tasks[0].status).toBe('todo')
  })

  it('keeps a column without cards narrow', () => {
    expect(at('.pm-kanban-col[data-column="blocked"]').hasClass('pm-kanban-col--empty')).toBe(true)
    expect(at('.pm-kanban-col[data-column="todo"]').hasClass('pm-kanban-col--empty')).toBe(false)
  })
})
