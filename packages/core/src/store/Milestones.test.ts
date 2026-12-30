import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Task, makeDefaultFilter, makeTask } from '../types'
import { hydrateMilestones, liftMilestones, milestoneLinesFit, milestoneMode, parentMilestoneMode } from './Milestones'
import { applyTaskFilterPromote, isQueryActive } from './TaskFilter'
import { hydrateSavedViews } from './YamlHydrator'

const task = (id: string, subtasks: Task[] = []): Task => makeTask({ id, title: id, subtasks })
const stone = (id: string, subtasks: Task[] = []): Task => ({ ...task(id, subtasks), type: 'milestone' })

describe('milestones in views', () => {
  it('go by what was picked, then the settings, then show', () => {
    expect(milestoneMode('table')).toBe('rows')
    expect(milestoneMode('table', {}, { table: 'lines' })).toBe('lines')
    expect(milestoneMode('table', { table: 'rows' }, { table: 'lines' })).toBe('rows')
    expect(milestoneMode('gantt', { gantt: 'lines' })).toBe('lines')
    expect(milestoneMode('kanban', { kanban: 'lines' })).toBe('rows')
    expect(DEFAULT_SETTINGS.defaultMilestones).toEqual({})
  })

  it('read back only what a view can do, saved views included', () => {
    const raw = { table: 'lines', gantt: 'no', kanban: 'hidden', matrix: 'lines', other: 'hidden' }
    expect(hydrateMilestones(raw)).toEqual({ table: 'lines', kanban: 'hidden' })
    expect(hydrateSavedViews([{ id: 'v', name: 'V', milestones: raw }])[0].milestones).toEqual({
      table: 'lines',
      kanban: 'hidden'
    })
    expect(hydrateSavedViews([{ id: 'v', name: 'V' }])[0]).not.toHaveProperty('milestones')
  })

  it('of the project above stay out until picked, or go with the view when that project is in it', () => {
    expect(parentMilestoneMode('table')).toBe('hidden')
    expect(parentMilestoneMode('table', { table: 'lines' })).toBe('hidden')
    expect(parentMilestoneMode('table', { table: 'lines' }, {}, true)).toBe('lines')
    expect(parentMilestoneMode('gantt', {}, { parents: { gantt: 'lines' } })).toBe('lines')
    expect(parentMilestoneMode('gantt', { parents: { gantt: 'hidden' } }, { parents: { gantt: 'lines' } })).toBe(
      'hidden'
    )
    expect(parentMilestoneMode('kanban', { kanban: 'hidden', parents: { kanban: 'rows' } })).toBe('hidden')
    const raw = { gantt: 'hidden', parents: { gantt: 'lines', kanban: 'rows', calendar: 'x' } }
    expect(hydrateMilestones(raw)).toEqual({ gantt: 'hidden', parents: { gantt: 'lines' } })
    expect(hydrateMilestones({ parents: 'x' })).toEqual({})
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
