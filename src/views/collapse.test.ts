import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, flattenTasks, makeProject, makeTask, type PMSettings, type Project } from '@dotpm/core'
import { layoutRows, type GanttGroup } from '@dotpm/ui'
import { anyCollapsed, collapsedTaskIds, foldRows, innermostOpen, openAll, toggleCollapsed } from './collapse'

function settings(): PMSettings {
  return structuredClone(DEFAULT_SETTINGS)
}

function project(filePath: string, tasks: Project['tasks'] = []): Project {
  return { ...makeProject('A', filePath), tasks }
}

const parent = (id: string, childId: string) => makeTask({ id, subtasks: [makeTask({ id: childId })] })

describe('collapsedTaskIds', () => {
  it('merges the lists of every project in the scope', () => {
    const cfg = settings()
    cfg.collapsedTasks['Projects/A.md'] = ['t1']
    cfg.collapsedTasks['Projects/B.md'] = ['t2']

    const ids = collapsedTaskIds(cfg, [project('Projects/A.md'), project('Projects/B.md')])

    expect([...ids].sort()).toEqual(['t1', 't2'])
  })

  it('reads nothing for a project with no record', () => {
    expect(collapsedTaskIds(settings(), [project('Projects/A.md')]).size).toBe(0)
  })
})

describe('toggleCollapsed', () => {
  it('adds an id and takes it back out', () => {
    const cfg = settings()
    const p = project('Projects/A.md')

    toggleCollapsed(cfg, p, 't1')
    expect(cfg.collapsedTasks['Projects/A.md']).toEqual(['t1'])

    toggleCollapsed(cfg, p, 't1')
    expect(cfg.collapsedTasks['Projects/A.md']).toEqual([])
  })

  it('leaves the other projects alone', () => {
    const cfg = settings()
    cfg.collapsedTasks['Projects/B.md'] = ['t2']

    toggleCollapsed(cfg, project('Projects/A.md'), 't1')

    expect(cfg.collapsedTasks['Projects/B.md']).toEqual(['t2'])
  })

  it('keeps the state a reload of the tasks cannot reach', () => {
    const cfg = settings()
    const p = project('Projects/A.md', [parent('t1', 't1a')])
    toggleCollapsed(cfg, p, 't1')

    // What an external edit does: the task objects are replaced wholesale.
    p.tasks = [parent('t1', 't1a')]

    expect(collapsedTaskIds(cfg, [p]).has('t1')).toBe(true)
  })
})

describe('folding level by level', () => {
  const scope = () => {
    const root = { ...project('Projects/A.md', [parent('t1', 't1a')]), id: 'root' }
    const deep = makeTask({ id: 'd1', subtasks: [parent('d2', 'd3')] })
    const child = { ...project('Projects/B.md', [deep]), id: 'child' }
    for (const p of [root, child]) {
      p.taskIndex = new Map(flattenTasks(p.tasks).map(({ task, parentId }) => [task.id, { task, parentId }]))
    }
    return [root, child]
  }
  const groupsOf = ([root, child]: Project[]) =>
    [
      { ...root, parentId: null, progress: null },
      { ...child, parentId: root.id, progress: null }
    ] satisfies GanttGroup[]

  it('folds the innermost level first and ends at the outermost heading', () => {
    const cfg = settings()
    const projects = scope()
    const steps: string[][] = []
    for (let i = 0; i < 6; i++) {
      const ids = collapsedTaskIds(cfg, projects)
      steps.push(innermostOpen(layoutRows(groupsOf(projects), ids), ids))
      foldRows(cfg, projects, steps[i], '')
    }
    expect(steps).toEqual([['d2'], ['d1'], ['child', 't1'], ['root'], [], []])
    expect(cfg.collapsedTasks).toEqual({ 'Projects/A.md': ['t1', 'root'], 'Projects/B.md': ['d2', 'd1', 'child'] })
  })

  it('passes over what a folded row hides, and tasks where they do not fold', () => {
    const projects = scope()
    const rows = (ids: Set<string>) => layoutRows(groupsOf(projects), ids)
    const ids = new Set(['child'])
    expect(innermostOpen(rows(ids), ids)).toEqual(['t1'])
    expect(innermostOpen(rows(new Set()), new Set(), false)).toEqual(['child'])
  })

  it('keeps the heading of a value with the project named for it', () => {
    const cfg = settings()
    const p = project('Projects/A.md')
    foldRows(cfg, [p], ['group:status:todo'], p.filePath)
    expect(anyCollapsed(cfg, [p], false, 'status')).toBe(true)
    openAll(cfg, [p], false)
    expect(anyCollapsed(cfg, [p], false, 'status')).toBe(false)
  })
})

describe('openAll', () => {
  it('leaves a folded project alone where projects head nothing', () => {
    const cfg = settings()
    const p = project('Projects/A.md')
    cfg.collapsedTasks[p.filePath] = ['t1', p.id]

    openAll(cfg, [p], false)
    expect(cfg.collapsedTasks[p.filePath]).toEqual([p.id])

    openAll(cfg, [p], true)
    expect(cfg.collapsedTasks[p.filePath]).toEqual([])
  })
})
