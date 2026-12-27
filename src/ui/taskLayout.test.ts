// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { expect, it } from 'vitest'
import { type TaskLayout, DEFAULT_SETTINGS, DEFAULT_TASK_LAYOUT } from '@dotpm/core'
import { placed, renderTaskLayoutEditor } from './taskLayout'

it('puts an entry in front of another, or at the end, whether or not it was there', () => {
  expect(placed(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
  expect(placed(['a', 'b'], 'a', null)).toEqual(['b', 'a'])
  expect(placed(['a', 'b'], 'x', 'b')).toEqual(['a', 'x', 'b'])
  expect(placed(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
})

it('hides a part, brings it back and moves it with the keyboard', () => {
  let layout: TaskLayout = structuredClone(DEFAULT_TASK_LAYOUT)
  renderTaskLayoutEditor(document.body, layout, DEFAULT_SETTINGS, (next) => (layout = next))
  const part = (id: string): HTMLElement => {
    const el = document.querySelector<HTMLElement>(`[data-part="${id}"]`)
    if (!el) throw new Error(id)
    return el
  }
  part('priority').querySelector<HTMLElement>('.pm-sheet-hide')?.click()
  expect(layout.fields).not.toContain('priority')
  expect(part('priority').hasClass('is-hidden')).toBe(true)
  // Moved past while hidden, it still stands where it was put.
  part('priority').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
  expect(layout.fields).not.toContain('priority')
  part('priority').querySelector<HTMLElement>('.pm-sheet-hide')?.click()
  expect(layout.fields.slice(0, 4)).toEqual(['type', 'status', 'priority', 'start'])
  part('status').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
  expect(layout.fields.slice(0, 2)).toEqual(['status', 'type'])
  part('time').querySelector<HTMLElement>('.pm-sheet-hide')?.click()
  expect(layout.modules).toEqual(['description', 'subtasks'])
})
