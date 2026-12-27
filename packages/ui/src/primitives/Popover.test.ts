// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { describe, expect, it } from 'vitest'
import { Popover } from './Popover'

describe('Popover', () => {
  it('closes when its anchor is pressed again, and opens the next time', () => {
    const anchor = document.body.appendChild(document.createElement('button'))
    const press = () => Popover.show({ anchor }, (el) => el.setText('Hello'))
    const count = () => document.querySelectorAll('.pm-pop').length
    press()
    expect(count()).toBe(1)
    press()
    expect(count()).toBe(0)
    press()
    expect(count()).toBe(1)
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(count()).toBe(0)
  })
})
