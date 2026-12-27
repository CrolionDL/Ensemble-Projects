import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type PMSettings, type Task, makeProject, makeTask } from '../types'
import { duePatch } from './CalendarLayout'
import { resolveProjectConfig } from './ProjectConfig'
import { refusedEdit } from './TaskEdits'

const settings: PMSettings = { ...DEFAULT_SETTINGS }
const config = resolveProjectConfig(makeProject('P', 'P.md'), settings)
const task = (over: Partial<Task> = {}): Task => makeTask({ id: 't', status: 'todo', progress: 20, ...over })

describe('refusedEdit', () => {
  it('takes only options the project has, and leaves alone what is there already', () => {
    expect(refusedEdit(task(), { status: 'done' }, config)).toBeNull()
    expect(refusedEdit(task(), { status: 'peer-complete' }, config)).toBe('status')
    expect(refusedEdit(task(), { priority: 'nope' }, config)).toBe('priority')
    expect(refusedEdit(task({ status: 'old-value' }), { status: 'old-value', priority: 'high' }, config)).toBeNull()
    expect(refusedEdit(task(), { customFields: { other: 'x' } }, config)).toBe('field')
    expect(refusedEdit(task({ customFields: { other: 'x' } }), { customFields: { other: 'y' } }, config)).toBeNull()
  })

  it('refuses progress that is worked out, or is no step of the scale', () => {
    const dated = { progressMode: 'by-date', start: '2026-01-01', due: '2026-12-31' } as const
    expect(refusedEdit(task(), { progress: 80 }, config)).toBeNull()
    expect(refusedEdit(task(dated), { progress: 80 }, config)).toBe('progress-fixed')
    expect(refusedEdit(task({ status: 'done' }), { progress: 80 }, config)).toBe('progress-fixed')
    expect(refusedEdit(task({ subtasks: [task({ id: 's' })] }), { progress: 80 }, config)).toBe('progress-fixed')
    expect(refusedEdit(task({ progressCeiling: 50 }), { progress: 80 }, config)).toBe('progress-step')
    expect(refusedEdit(task(), { progress: 83 }, config)).toBe('progress-step')
  })
})

describe('duePatch', () => {
  it('brings the start along only for a date before it, and not when the date is cleared', () => {
    const later = task({ start: '2026-01-20' })
    expect(duePatch(later, '2026-01-10')).toEqual({ start: '2026-01-10', due: '2026-01-10' })
    expect(duePatch(later, '2026-01-20')).toEqual({ due: '2026-01-20' })
    expect(duePatch(later, '')).toEqual({ due: '' })
  })
})
