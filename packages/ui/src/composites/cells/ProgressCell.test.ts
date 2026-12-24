// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { ProgressCell } from './ProgressCell'

const cell = (props: Partial<ConstructorParameters<typeof ProgressCell>[1]>) => {
  document.body.empty()
  const onSave = vi.fn<(value: number) => Promise<void>>(async () => {})
  const { el } = new ProgressCell(document.body.createEl('tr'), { value: 30, color: 'red', onSave, ...props })
  el.find('.pm-progress')?.click()
  return { el, onSave }
}

describe('ProgressCell', () => {
  it('offers the choices and saves the one picked', () => {
    const { onSave } = cell({ choices: [0, 30, 70] })
    const items = [...document.body.querySelectorAll<HTMLElement>('.pm-pop-item')]
    expect(items.map((item) => item.textContent)).toEqual(['0%', '30%', '70%'])
    items[2].click()
    expect(onSave).toHaveBeenCalledWith(70)
    expect(document.body.querySelector('.pm-pop-item')).toBeNull()
  })

  it('stays read-only when the value is worked out', () => {
    const { el } = cell({ choices: [0, 30], fixedReason: 'Added up from subtasks' })
    expect(document.body.querySelector('.pm-pop-item')).toBeNull()
    expect(el.querySelector('input')).toBeNull()
  })
})
