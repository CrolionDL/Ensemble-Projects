import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  type Project,
  type Task,
  makeProject,
  makeTask,
  rebuildTaskIndex,
  resolveProjectConfig
} from '@dotpm/core'
import { type BulkEdit, planBulkEdit } from './bulkEdits'

const project = (title: string, tasks: Task[], own: Partial<Project> = {}): Project => {
  const made = Object.assign(makeProject(title, `${title}.md`), { tasks }, own)
  rebuildTaskIndex(made)
  return made
}
const task = (id: string, over: Partial<Task> = {}): Task =>
  makeTask({ id, title: id, status: 'todo', start: '', due: '', ...over })

describe('planBulkEdit', () => {
  const accepted = { id: 'accepted', label: 'Accepted', color: '#0a0', icon: '', complete: true }
  const left = project('Left', [task('l1'), task('l2', { status: 'done' })], {
    config: { statuses: [...DEFAULT_SETTINGS.statuses, accepted] }
  })
  const right = project('Right', [
    task('r1', { start: '2026-01-20', due: '2026-01-30' }),
    task('r2', { progressMode: 'by-date', start: '2026-01-01', due: '2026-12-31' }),
    task('r3')
  ])
  const plan = (edit: BulkEdit) =>
    planBulkEdit(
      [
        { project: left, taskIds: ['l1', 'l2'] },
        { project: right, taskIds: ['r1', 'r2', 'r3'] }
      ],
      edit,
      (of) => resolveProjectConfig(of, DEFAULT_SETTINGS)
    )
  const taken = (made: ReturnType<typeof plan>): string[] => made.jobs.flatMap(({ patches }) => [...patches.keys()])

  it('gives a status only to tasks of projects that have it', () => {
    const made = plan({ status: 'accepted' })
    expect(taken(made)).toEqual(['l1', 'l2'])
    expect(made.skipped.map((entry) => entry.task.id)).toEqual(['r1', 'r2', 'r3'])
  })

  it('leaves out tasks whose progress is worked out, and changes nothing while planning', () => {
    const made = plan({ progress: 80 })
    expect(taken(made)).toEqual(['l1', 'r1', 'r3'])
    expect(made.skipped.map((entry) => entry.task.id)).toEqual(['l2', 'r2'])
    expect(right.tasks.map(({ progress }) => progress)).toEqual([0, 0, 0])
  })

  it('says which starts move with an earlier due date', () => {
    const made = plan({ due: '2026-01-10' })
    expect(made.startsMoved.map(({ id }) => id)).toEqual(['r1'])
    expect(made.jobs[1].patches.get('r1')).toEqual({ start: '2026-01-10', due: '2026-01-10' })
    expect(made.jobs[1].patches.get('r3')).toEqual({ due: '2026-01-10' })
  })
})
