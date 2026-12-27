// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatePicker } from './datePicker'
import { Popover } from '#primitives/Popover'

const NOW = '2026-12-26'

describe('date picker', () => {
  const onPick = vi.fn<(value: string) => void>()
  const open = (value: string): Popover =>
    openDatePicker({ anchor: document.body.createEl('button'), value, onPick, clearable: true })
  const field = (): HTMLInputElement => document.body.find('.pm-date-field input') as HTMLInputElement
  const type = (value: string): void => {
    field().value = value
    field().dispatchEvent(new Event('input'))
  }
  const press = (key: string): boolean => field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  const day = (iso: string): HTMLElement | null => document.body.find(`.pm-date-day[data-date="${iso}"]`)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(`${NOW}T12:00:00`))
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.empty()
    onPick.mockClear()
  })

  it('holds today where there is no date, for Enter to take', () => {
    open('')
    expect(field().value).toBe(NOW)
    expect(day(NOW)?.hasClass('pm-date-day--chosen')).toBe(true)
    press('Enter')
    expect(onPick).toHaveBeenCalledExactlyOnceWith(NOW)
  })

  it('sets nothing when it was only looked at', () => {
    open('').close()
    open('2026-12-01').close()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('keeps what was typed on a click elsewhere, and drops it on Escape', () => {
    const pop = open('2026-12-01')
    type('2027-03-18')
    expect(day('2027-03-18')?.hasClass('pm-date-day--chosen')).toBe(true)
    pop.close()
    expect(onPick).toHaveBeenCalledExactlyOnceWith('2027-03-18')
    onPick.mockClear()
    open('2026-12-01')
    type('2027-03-18')
    press('Escape')
    expect(document.body.find('.pm-date-pop')).toBeNull()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('takes no year still being typed', () => {
    const pop = open('2026-12-01')
    type('0202-12-01')
    pop.close()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('picks a day from another month, and today by its icon', () => {
    open('2026-12-01')
    const buttons = document.body.findAll('.pm-date-head .pm-icon-btn')
    buttons[1].click()
    day('2027-01-05')?.click()
    expect(onPick).toHaveBeenLastCalledWith('2027-01-05')
    open('2026-12-01')
    document.body.find('.pm-date-field .pm-icon-btn')?.click()
    expect(onPick).toHaveBeenLastCalledWith(NOW)
  })

  it('clears a date that is set', () => {
    open('')
    expect(document.body.find('.pm-pop-item--danger')).toBeNull()
    document.body.empty()
    open('2026-12-01')
    document.body.find('.pm-pop-item--danger')?.click()
    expect(onPick).toHaveBeenCalledExactlyOnceWith('')
  })
})
