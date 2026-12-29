import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Task, makeDefaultFilter, makeTask } from '../types'
import { hydrateMilestones, liftMilestones, milestoneLinesFit, milestoneMode } from './Milestones'
import { applyTaskFilterPromote, isQueryActive } from './TaskFilter'
import { hydrateSavedViews } from './YamlHydrator'

const task = (id: string, subtasks: Task[] = []): Task => makeTask({ id, title: id, subtasks })
const stone = (id: string, subtasks: Task[] = []): Task => ({ ...task(id, subtasks), type: 'milestone' })

describe('milestones in views', () => {
  it('go by what was picked, then the settings, then show', () => {
    expect(milestoneMode('table')).toBe('rows')
    expect(milestoneMode('table', {}, { table: 'lines' })).toBe('lines')
    expect(milestoneMode('table', { table: 'rows' }, { table: 'lines' })).toBe('rows')
    expect(milestoneMode('gantt', { gantt: 'lines' })).toBe('rows')
    expect(DEFAULT_SETTINGS.defaultMilestones).toEqual({})
  })

  it('read back only what a view can do, saved views included', () => {
    const raw = { table: 'lines', gantt: 'lines', kanban: 'hidden', matrix: 3, other: 'hidden' }
    expect(hydrateMilestones(raw)).toEqual({ table: 'lines', kanban: 'hidden' })
    expect(hydrateSavedViews([{ id: 'v', name: 'V', milestones: raw }])[0].milestones).toEqual({
      table: 'lines',
      kanban: 'hidden'
    })
    expect(hydrateSavedViews([{ id: 'v', name: 'V' }])[0]).not.toHaveProperty('milestones')
  })

  it('leave their subtasks in their place, and untouched tasks as they are', () => {
    const plain = task('plain')
    const tasks = [plain, task('a', [stone('m', [task('b')])]), stone('n', [stone('o', [task('c')])])]
    const lifted = liftMilestones(tasks, () => true)
    expect(lifted.map(({ id, subtasks }) => [id, subtasks.map((sub) => sub.id)])).toEqual([
      ['plain', []],
      ['a', ['b']],
      ['c', []]
    ])
    expect(lifted[0]).toBe(plain)
    expect(liftMilestones([plain], () => true)[0]).toBe(plain)
  })

  it('are hidden without counting as a filter', () => {
    const query = { filter: makeDefaultFilter(), text: '', hideMilestones: true }
    expect(isQueryActive(query)).toBe(false)
    const shown = applyTaskFilterPromote([stone('m', [task('b')]), task('a')], query, {
      statuses: [],
      customFields: [],
      projectOf: () => undefined
    })
    expect(shown.map(({ id }) => id)).toEqual(['b', 'a'])
  })

  it('are lines only where dates run down the table', () => {
    const due = [{ key: 'due' as const, dir: 'asc' as const }]
    expect(milestoneLinesFit(due, 'none')).toBe(true)
    expect(milestoneLinesFit(due, 'project')).toBe(true)
    expect(milestoneLinesFit(due, 'status')).toBe(false)
    expect(milestoneLinesFit(due, 'none', 'x')).toBe(false)
    expect(milestoneLinesFit([{ key: 'start', dir: 'asc' }], 'none')).toBe(false)
    expect(milestoneLinesFit([], 'none')).toBe(false)
  })
})
