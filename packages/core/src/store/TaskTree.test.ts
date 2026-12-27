import { describe, expect, it } from 'vitest'
import { type Task, makeTask } from '../types'
import { type TaskNode, buildTaskTree } from './TaskTree'

const node = (
  id: string,
  subtaskIds: string[] = [],
  parentId: string | null = null,
  over: Partial<Task> = {}
): TaskNode => ({
  task: makeTask({ id, title: id, createdAt: '2026-01-01', filePath: `${id}.md`, ...over }),
  subtaskIds,
  parentId
})
const shape = (tasks: Task[]): unknown[] =>
  tasks.map((task) => (task.subtasks.length ? [task.id, shape(task.subtasks)] : task.id))

describe('buildTaskTree', () => {
  it('follows the lists, in their order, with anything unlisted after', () => {
    const nodes = [node('c'), node('a', ['a2', 'a1']), node('a1', [], 'a'), node('a2', [], 'a'), node('b')]
    expect(shape(buildTaskTree(nodes, ['b', 'a']))).toEqual(['b', ['a', ['a2', 'a1']], 'c'])
  })

  it('shows a task once when its own note names a parent the project list does not know of', () => {
    const nodes = [node('a'), node('b', [], 'a')]
    expect(shape(buildTaskTree(nodes, ['a', 'b']))).toEqual([['a', ['b']]])
  })

  it('lets the task itself choose between two parents listing it', () => {
    expect(shape(buildTaskTree([node('a', ['c']), node('b', ['c']), node('c', [], 'b')], ['a', 'b']))).toEqual([
      'a',
      ['b', ['c']]
    ])
    expect(shape(buildTaskTree([node('a', ['c']), node('b', ['c']), node('c')], ['a', 'b']))).toEqual([
      ['a', ['c']],
      'b'
    ])
  })

  it('cuts a circle where the project lists it, losing nobody', () => {
    const nodes = [node('a', ['b'], 'c'), node('b', ['c'], 'a'), node('c', ['a'], 'b'), node('self', ['self'], 'self')]
    expect(shape(buildTaskTree(nodes, ['b', 'self']))).toEqual([['b', [['c', ['a']]]], 'self'])
  })

  it('shows the live one of an id and not the archived, whichever is read first', () => {
    const live = node('a', [], null, { title: 'live', createdAt: '2026-05-01' })
    const old = node('a', [], null, { title: 'old', archived: true })
    for (const nodes of [
      [live, old],
      [old, live]
    ]) {
      expect(buildTaskTree(nodes, ['a']).map(({ title }) => title)).toEqual(['live'])
    }
  })

  it('shows the older of two live ones, the same every time', () => {
    const first = node('a', [], null, { title: 'first' })
    const copy = node('a', [], null, { title: 'copy', createdAt: '2026-03-01', filePath: 'a copy.md' })
    for (const nodes of [
      [first, copy],
      [copy, first]
    ]) {
      expect(buildTaskTree(nodes, ['a']).map(({ title }) => title)).toEqual(['first'])
    }
  })
})
