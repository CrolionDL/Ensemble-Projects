// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { type ItemView, Platform } from 'obsidian'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { type Project, type Task, buildTaskIndex, makeProject, makeTask, setLocale } from '@dotpm/core'
import { NativeHeader, taskCrumbs } from './pageNav'

vi.mock('obsidian', async (original) => ({ ...(await original<object>()), Platform: { isMobile: false } }))

const page = (html: string): { view: ItemView; close: () => void } => {
  const containerEl = activeDocument.body.createDiv()
  containerEl.innerHTML = html
  const done: (() => void)[] = []
  const view = { containerEl, register: (fn: () => void) => done.push(fn) } as unknown as ItemView
  return { view, close: () => done.forEach((fn) => fn()) }
}
const HEADER =
  '<div class="view-header"><div class="view-header-nav-buttons"></div><i></i><div class="view-actions"></div></div>'

describe('NativeHeader', () => {
  const openSettings = vi.fn<() => void>()
  const reminders = { renderBell: (el: HTMLElement) => el.createEl('button', { cls: 'pm-bell' }) }
  const plugin = { openSettings, reminders } as unknown as PMPlugin

  afterEach(() => {
    Object.assign(Platform, { isMobile: false })
    activeDocument.body.empty()
  })

  it('moves the native buttons, again after a redraw, and puts them back on close', () => {
    const { view, close } = page(HEADER)
    const native = new NativeHeader(view, plugin)
    const before = view.containerEl.innerHTML
    for (let i = 0; i < 2; i++) {
      const row = activeDocument.body.createDiv()
      const [start, end] = [row.createDiv(), row.createDiv()]
      native.mount(start, end)
      expect(start.querySelector('.view-header-nav-buttons')).not.toBeNull()
      expect(end.querySelector('.view-actions')).not.toBeNull()
      const settings = end.querySelectorAll<HTMLElement>('.pm-icon-btn')
      expect(settings).toHaveLength(1)
      expect(settings[0].previousElementSibling?.classList.contains('pm-bell')).toBe(true)
      expect(settings[0].nextElementSibling?.classList.contains('view-actions')).toBe(true)
      settings[0].click()
      expect(openSettings).toHaveBeenCalledTimes(i + 1)
      expect(view.containerEl.classList.contains('pm-view--own-header')).toBe(true)
      row.remove()
    }
    close()
    expect(view.containerEl.innerHTML).toBe(before)
    expect(view.containerEl.classList.contains('pm-view--own-header')).toBe(false)
  })

  it('leaves the native header alone on mobile and when it is not the one it knows', () => {
    const mount = (html: string): HTMLElement => {
      const { view } = page(html)
      new NativeHeader(view, plugin).mount(activeDocument.body.createDiv(), activeDocument.body.createDiv())
      return view.containerEl
    }
    expect(mount('<div class="view-header"></div>').classList.contains('pm-view--own-header')).toBe(false)
    Object.assign(Platform, { isMobile: true })
    const el = mount(HEADER)
    expect(el.classList.contains('pm-view--own-header')).toBe(false)
    expect(el.querySelector('.view-header .view-actions')).not.toBeNull()
  })
})

describe('taskCrumbs', () => {
  it('leads from home through the projects and the tasks above', () => {
    setLocale('zh')
    const inner: Task = makeTask({ id: 'inner', title: 'Inner', filePath: 'inner.md' })
    const outer = makeTask({ id: 'outer', title: 'Outer', filePath: 'outer.md', subtasks: [inner] })
    const project: Project = { ...makeProject('Child', 'Child.md'), tasks: [outer], taskIndex: buildTaskIndex([outer]) }
    const router = {
      openDashboard: vi.fn(() => Promise.resolve()),
      openScope: vi.fn(() => Promise.resolve()),
      tasksScope: (path: string) => ({ kind: 'project', path })
    }
    const plugin = {
      router,
      index: { ancestorRefs: () => [{ title: 'Root', path: 'Root.md' }] }
    } as unknown as PMPlugin
    const openTask = vi.fn()
    const crumbs = taskCrumbs(plugin, project, 'inner', openTask)
    expect(crumbs.map((entry) => entry.title)).toEqual(['总览', 'Root', 'Child', 'Outer', 'Inner'])
    for (const entry of crumbs) entry.onOpen(false)
    expect(router.openDashboard).toHaveBeenCalledOnce()
    expect(router.openScope.mock.calls.map(([scope]: unknown[]) => scope)).toEqual([
      { kind: 'project', path: 'Root.md' },
      { kind: 'project', path: 'Child.md' }
    ])
    expect(openTask.mock.calls).toEqual([
      ['outer.md', false],
      ['inner.md', false]
    ])
    setLocale('en')
  })
})
