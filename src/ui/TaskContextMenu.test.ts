// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { makeProject, makeTask } from '@dotpm/core'
import { attachTaskMenu } from './TaskContextMenu'

const shown = vi.hoisted(() => vi.fn<() => void>())

vi.mock('./ModalFactory', () => ({}))
vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  Menu: class {
    setUseNativeMenu(): this {
      return this
    }
    addItem(): this {
      return this
    }
    addSeparator(): this {
      return this
    }
    showAtMouseEvent(): void {
      shown()
    }
  }
}))

describe('attachTaskMenu', () => {
  afterEach(() => shown.mockClear())

  it('opens the task menu in place of the default one, and leaves fields and links theirs', () => {
    const row = activeDocument.body.createDiv()
    attachTaskMenu(row, makeTask(), {
      plugin: { index: { copiesOf: () => [] } } as unknown as PMPlugin,
      project: makeProject('P', 'P.md'),
      onRefresh: () => Promise.resolve()
    })
    const rightClick = (el: HTMLElement): boolean =>
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))

    expect(rightClick(row.createSpan())).toBe(false)
    expect(shown).toHaveBeenCalledTimes(1)
    expect(rightClick(row.createEl('input'))).toBe(true)
    expect(rightClick(row.createEl('a').createSpan())).toBe(true)
    expect(shown).toHaveBeenCalledTimes(1)
  })
})
