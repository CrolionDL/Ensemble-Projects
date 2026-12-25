// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProgressShares } from '@dotpm/core'
import { renderShareBar, renderWeightBar } from './ShareBar'

const PARTS = [
  { id: 'a', path: 'a.md', title: 'A', color: '#111111', value: 80 },
  { id: 'b', path: 'b.md', title: 'B', color: '#222222', value: 40 },
  { id: 'c', path: 'c.md', title: 'C', color: '#333333', value: null }
]

describe('renderShareBar', () => {
  let host: HTMLElement
  let onChange: ReturnType<typeof vi.fn<(shares: ProgressShares) => void>>

  beforeEach(() => {
    host = createDiv()
    onChange = vi.fn<(shares: ProgressShares) => void>()
    renderShareBar(host, { parts: PARTS, shares: { a: 50, b: 25, c: 25 }, onChange })
    const bar = host.querySelector('.pm-share-bar')
    if (bar) bar.getBoundingClientRect = () => new DOMRect(0, 0, 200, 30)
  })
  const widths = () => [...host.querySelectorAll<HTMLElement>('.pm-share-segment')].map((el) => el.style.width)
  const overall = () => host.querySelector('.pm-share-overall')?.textContent
  const pointer = (type: string, clientX: number) => {
    const handle = host.querySelector<HTMLElement>('.pm-share-handle')
    if (!handle) throw new Error('no handle')
    handle.setPointerCapture = () => {}
    handle.dispatchEvent(new PointerEvent(type, { clientX, button: 0, pointerId: 1 }))
  }

  it('draws the stored split and leaves a part with nothing to count out of the result', () => {
    expect(widths()).toEqual(['50%', '25%', '25%'])
    expect(overall()).toContain('67%')
  })

  it('previews while dragging and saves once on release', () => {
    pointer('pointerdown', 100)
    pointer('pointermove', 80)
    pointer('pointermove', 60)
    expect(widths()).toEqual(['30%', '45%', '25%'])
    expect(overall()).toContain('56%')
    expect(onChange).not.toHaveBeenCalled()
    pointer('pointerup', 60)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ a: 30, b: 45, c: 25 })
  })

  it('saves nothing for a click that moves nothing', () => {
    pointer('pointerdown', 100)
    pointer('pointerup', 100)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes a typed number and scales the rest', () => {
    const input = host.querySelector('input')
    if (!input) throw new Error('no input')
    input.value = '80'
    input.dispatchEvent(new Event('change'))
    expect(onChange).toHaveBeenCalledWith({ a: 80, b: 10, c: 10 })
  })

  it('moves with the arrow keys and evens out on request', () => {
    host
      .querySelector('.pm-share-handle')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }))
    expect(onChange).toHaveBeenLastCalledWith({ a: 60, b: 15, c: 25 })
    host.querySelector('button')?.click()
    expect(onChange).toHaveBeenLastCalledWith({ a: 34, b: 33, c: 33 })
  })
})

describe('renderWeightBar', () => {
  const draw = (weights: number[]) => {
    const host = createDiv()
    const onChange = vi.fn<(weights: number[]) => void>()
    const onEven = vi.fn<() => void>()
    renderWeightBar(host, { parts: PARTS, weights, onChange, onEven })
    return { host, onChange, onEven }
  }

  it('shows weights as percents and changes only the task typed into', () => {
    const { host, onChange } = draw([1, 1, 2])
    const inputs = [...host.querySelectorAll('input')]
    expect(inputs.map((input) => input.value)).toEqual(['25', '25', '50'])
    inputs[2].value = '80'
    inputs[2].dispatchEvent(new Event('change'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith([1, 1, 8])
    expect(inputs.map((input) => input.value)).toEqual(['10', '10', '80'])
  })

  it('leaves evening out to the caller', () => {
    const { host, onChange, onEven } = draw([1, 1, 2])
    host.querySelector('button')?.click()
    expect(onEven).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes away the handle beside a segment too narrow to grab', () => {
    const cramped = [...draw([50, 49, 1]).host.querySelectorAll('.pm-share-handle')].map((el) =>
      el.classList.contains('pm-share-handle--cramped')
    )
    expect(cramped).toEqual([false, true])
  })
})
