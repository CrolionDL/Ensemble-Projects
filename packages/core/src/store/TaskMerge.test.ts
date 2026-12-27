import { describe, expect, it } from 'vitest'
import type { Task } from '../types'
import { mergeEdits } from './TaskMerge'
import { makeTask } from '../types'

const task = (id: string, over: Partial<Task> = {}): Task =>
  makeTask({ id, title: id, createdAt: '', updatedAt: '', ...over })
const ids = (tasks?: Task[]): string[] | undefined => tasks?.map(({ id }) => id)

describe('mergeEdits', () => {
  const base = task('top', {
    due: '2026-01-10',
    subtasks: [task('a'), task('b'), task('c', { subtasks: [task('c1')] })]
  })
  const copy = (edit: (draft: Task) => void = () => undefined): Task => {
    const draft = structuredClone(base)
    edit(draft)
    return draft
  }
  const drop = (id: string) => (draft: Task) => (draft.subtasks = draft.subtasks.filter((sub) => sub.id !== id))

  it('writes only what was changed here, and nothing when nothing was', () => {
    const live = copy((now) => (now.title = 'Renamed elsewhere'))
    expect(mergeEdits(base, copy(), live)).toEqual({ patch: {}, conflicts: [] })
    expect(
      mergeEdits(
        base,
        copy((mine) => (mine.due = '2026-02-01')),
        live
      )
    ).toEqual({
      patch: { due: '2026-02-01' },
      conflicts: []
    })
  })

  it('keeps a subtask added elsewhere while another is edited, added or removed here', () => {
    const live = copy((now) => now.subtasks.push(task('new', { title: 'From elsewhere' })))
    const edited = mergeEdits(
      base,
      copy((mine) => (mine.subtasks[0].status = 'done')),
      live
    )
    expect(ids(edited.patch.subtasks)).toEqual(['a', 'b', 'c', 'new'])
    expect(edited.patch.subtasks?.[0].status).toBe('done')
    const removed = mergeEdits(base, copy(drop('b')), live)
    expect(ids(removed.patch.subtasks)).toEqual(['a', 'c', 'new'])
    const added = mergeEdits(
      base,
      copy((mine) => mine.subtasks.push(task('mine'))),
      live
    )
    expect(ids(added.patch.subtasks)).toEqual(['a', 'b', 'c', 'new', 'mine'])
    for (const { conflicts } of [edited, removed, added]) expect(conflicts).toEqual([])
  })

  it('does not bring back a subtask deleted elsewhere, and says so when it was edited here', () => {
    const live = copy(drop('a'))
    const quiet = mergeEdits(
      base,
      copy((mine) => (mine.subtasks[1].title = 'B')),
      live
    )
    expect(ids(quiet.patch.subtasks)).toEqual(['b', 'c'])
    expect(quiet.conflicts).toEqual([])
    const lost = mergeEdits(
      base,
      copy((mine) => (mine.subtasks[0].title = 'A')),
      live
    )
    expect(ids(lost.patch.subtasks)).toEqual(['b', 'c'])
    expect(lost.conflicts).toMatchObject([{ taskId: 'a', kind: 'gone' }])
  })

  it('asks before removing a subtask that was changed since, even deep down', () => {
    const live = copy((now) => (now.subtasks[2].subtasks[0].progress = 40))
    const mine = mergeEdits(base, copy(drop('c')), live)
    expect(mine.conflicts).toMatchObject([{ taskId: 'c', kind: 'removed' }])
    expect(ids(mine.patch.subtasks)).toEqual(['a', 'b'])
    expect(ids(mergeEdits(base, copy(drop('c')), live, 'theirs').patch.subtasks)).toEqual(['a', 'b', 'c'])
  })

  it('reports a field changed on both sides, unless to the same value', () => {
    const live = copy((now) => {
      now.due = '2026-03-01'
      now.subtasks[0].progress = 30
    })
    const draft = copy((mine) => {
      mine.due = '2026-04-01'
      mine.subtasks[0].progress = 30
    })
    const mine = mergeEdits(base, draft, live)
    expect(mine.conflicts).toEqual([
      { taskId: 'top', taskTitle: 'top', kind: 'field', field: 'due', mine: '2026-04-01', theirs: '2026-03-01' }
    ])
    expect(mine.patch.due).toBe('2026-04-01')
    expect(mergeEdits(base, draft, live, 'theirs').patch.due).toBeUndefined()
  })

  it('leaves the live task as it was', () => {
    const live = copy((now) => now.subtasks.push(task('new')))
    const before = structuredClone(live)
    const { patch } = mergeEdits(
      base,
      copy((mine) => (mine.subtasks[0].title = 'A')),
      live
    )
    expect(live).toEqual(before)
    expect(patch.subtasks?.[0]).not.toBe(live.subtasks[0])
  })
})
