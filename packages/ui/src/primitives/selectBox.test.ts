// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dressSelect } from './selectBox'

describe('dressSelect', () => {
  let select: HTMLSelectElement
  const box = (): HTMLButtonElement => {
    const el = document.querySelector<HTMLButtonElement>('.pm-select-box')
    if (!el) throw new Error('no box')
    return el
  }
  const items = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.pm-pop-item')]

  beforeEach(() => {
    document.body.empty()
    select = document.body.createEl('select')
    for (const id of ['a', 'b', 'c']) select.createEl('option', { value: id, text: id.toUpperCase() })
    select.value = 'b'
    dressSelect(select)
  })

  it('shows the value and hands a pick to the select', () => {
    const changed = vi.fn<() => void>()
    select.addEventListener('change', changed)
    expect(box().textContent).toBe('B')
    box().click()
    expect(items().map((item) => item.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    items()[2].click()
    expect(select.value).toBe('c')
    expect(changed).toHaveBeenCalledOnce()
    expect(box().textContent).toBe('C')
    expect(items()).toHaveLength(0)
  })

  it('says nothing when the same one is picked, and dresses a select once', () => {
    const changed = vi.fn<() => void>()
    select.addEventListener('change', changed)
    dressSelect(select)
    dressSelect(document.body.createEl('select', { attr: { 'aria-hidden': 'true' } }))
    expect(document.querySelectorAll('.pm-select-box')).toHaveLength(1)
    box().click()
    items()[1].click()
    expect(changed).not.toHaveBeenCalled()
  })
})
