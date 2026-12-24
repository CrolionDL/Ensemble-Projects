// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STATUSES, type ProgressScale } from '@dotpm/core'
import { renderStatusCategory } from './PaletteListEditor'
import { RULE_TEXT, renderRuleInput } from './ProgressRuleFields'

const type = (el: HTMLInputElement | HTMLSelectElement | null, value: string): void => {
  if (!el) throw new Error('no field')
  el.value = value
  el.dispatchEvent(new Event('change'))
}

describe('renderRuleInput', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = createDiv()
  })
  const render = (value?: ProgressScale) => {
    const onChange = vi.fn<(value: ProgressScale | undefined) => void>()
    renderRuleInput<ProgressScale>({ container: host, value, inherited: '10', rule: RULE_TEXT.scale, onChange })
    return onChange
  }

  it('saves what was typed, and inherits again when emptied', () => {
    const onChange = render()
    const input = host.querySelector('input')
    expect(input?.placeholder).toBe('10')
    type(input, '0, 50, 100')
    expect(onChange).toHaveBeenLastCalledWith([0, 50, 100])
    type(input, '')
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })

  it('says why text was refused and saves nothing', () => {
    const onChange = render(20)
    type(host.querySelector('input'), 'abc')
    expect(onChange).not.toHaveBeenCalled()
    expect(host.querySelector('.pm-rule-error')?.textContent).not.toBe('')
  })

  it('refuses a weight that is not a number', () => {
    expect(['0', '2.5', '-1', 'x', ' '].map(RULE_TEXT.weight.parse)).toEqual([0, 2.5, undefined, undefined, undefined])
  })
})

it('stores the picked category with the matching complete flag', () => {
  const status = { ...DEFAULT_STATUSES[1] }
  const onChanged = vi.fn<() => void>()
  const host = createDiv()
  renderStatusCategory(host, status, onChanged)
  const select = host.querySelector('select')
  expect(select?.value).toBe('in-progress')
  type(select, 'cancelled')
  expect(status).toMatchObject({ category: 'cancelled', complete: true })
  expect(onChanged).toHaveBeenCalledOnce()
})
