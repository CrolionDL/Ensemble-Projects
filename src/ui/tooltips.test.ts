// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { adoptSvgTitles, installTooltips } from './tooltips'

Object.assign(Node.prototype, {
  instanceOf(this: Node, type: new () => unknown): boolean {
    return this instanceof type
  }
})

describe('tooltips', () => {
  let host: HTMLElement
  const tip = (): string | null => document.querySelector('.pm-tooltip')?.textContent ?? null
  const over = (el: Element, buttons = 0): void => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, buttons }))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    installTooltips({
      app: { workspace: { on: () => ({}) } },
      registerEvent: () => {},
      register: () => {},
      registerDomEvent: (el: EventTarget, type: string, run: EventListener, options?: AddEventListenerOptions) =>
        el.addEventListener(type, run, options)
    } as unknown as PMPlugin)
    host = document.body.createDiv('pm-view')
  })
  afterEach(() => {
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    host.remove()
    vi.useRealTimers()
  })

  it('explains an element after a pause, once, until the pointer leaves it or presses', () => {
    const button = host.createEl('button', { attr: { 'aria-label': 'Add' } })
    over(button.createSpan())
    expect(tip()).toBeNull()
    vi.advanceTimersByTime(500)
    expect(tip()).toBe('Add')
    expect(document.querySelectorAll('.pm-tooltip')).toHaveLength(1)
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(tip()).toBeNull()
    over(host)
    over(button, 1)
    vi.advanceTimersByTime(500)
    expect(tip()).toBeNull()
  })

  it("leaves the rest of Obsidian's elements to Obsidian", () => {
    const other = document.body.createEl('button', { attr: { 'aria-label': 'Theirs' } })
    over(other)
    vi.advanceTimersByTime(500)
    expect(tip()).toBeNull()
    other.remove()
  })

  it("takes over the chart's titles", () => {
    const svg = host.createSvg('svg')
    const rect = svg.createSvg('rect')
    rect.createSvg('title').textContent = 'Draft\nto do'
    adoptSvgTitles(svg)
    expect(svg.querySelector('title')).toBeNull()
    over(rect)
    vi.advanceTimersByTime(500)
    expect(tip()).toBe('Draft\nto do')
  })
})
