import { describe, expect, it } from 'vitest'
import { Temporal } from '../dates'
import { DEFAULT_PRIORITIES, makeTask } from '../types'
import { tasksAbove } from './Plan'
import { effectiveDue, isUrgent, priorityAcross, quadrantOf } from './Quadrant'

const now = Temporal.PlainDate.from('2026-12-26')
const rules = { importantRanks: 2, urgentDays: 3 }

describe('quadrantOf', () => {
  it('goes by priority and due date', () => {
    const at = (priority: string, due: string) => quadrantOf({ priority }, due, DEFAULT_PRIORITIES, rules, now)
    expect(at('critical', '2026-12-29')).toBe('do')
    expect(at('high', '2026-12-30')).toBe('plan')
    expect(at('medium', '2026-12-01')).toBe('quick')
    expect(at('low', '')).toBe('later')
    expect(at('gone', '2026-12-26')).toBe('quick')
  })

  it('takes today as urgent whatever the days ahead', () => {
    expect(isUrgent('2026-12-26', 0, now)).toBe(true)
    expect(isUrgent('2026-12-27', 0, now)).toBe(false)
  })
})

describe('priorityAcross', () => {
  it('is the nearest priority on the other side', () => {
    expect(priorityAcross(DEFAULT_PRIORITIES, 2, true)).toBe('high')
    expect(priorityAcross(DEFAULT_PRIORITIES, 2, false)).toBe('medium')
  })

  it('is null where that side has none', () => {
    expect(priorityAcross(DEFAULT_PRIORITIES, 4, false)).toBeNull()
    expect(priorityAcross([], 2, true)).toBeNull()
  })
})

describe('effectiveDue', () => {
  it('takes the nearest date above a task without one', () => {
    const leaf = makeTask({ id: 'c', due: '' })
    const middle = makeTask({ id: 'b', due: '', subtasks: [leaf] })
    const top = makeTask({ id: 'a', due: '2026-12-30', subtasks: [middle] })
    const above = tasksAbove([top])
    expect(effectiveDue(leaf, above)).toBe('2026-12-30')
    leaf.due = '2026-12-27'
    expect(effectiveDue(leaf, above)).toBe('2026-12-27')
    expect(effectiveDue(makeTask({ due: '' }), above)).toBe('')
  })
})
