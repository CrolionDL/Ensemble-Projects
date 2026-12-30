import { type FlatTask, type SortDir, type Task, flattenTasks, isMilestoneLine, liftMilestones } from '@dotpm/core'
import type { TableHeading } from '../composites/ProjectHeadingRow'

/** A milestone drawn across the table, between the tasks due by it and those due later. */
export interface MilestoneLine {
  line: Task
}

export interface SplitTasks {
  /** The tree without the milestones that became lines. */
  tasks: Task[]
  /** Those, wherever they stood, as rows of the top level. */
  lines: FlatTask[]
}

export function splitMilestones(
  tasks: Task[],
  showArchived: boolean,
  /** Which of the milestones that could be lines are to be. */
  picks: (milestone: Task) => boolean = () => true
): SplitTasks {
  const isLine = (task: Task): boolean => isMilestoneLine(task, showArchived) && picks(task)
  const lines = flattenTasks(tasks)
    .filter(({ task }) => isLine(task))
    .map(({ task }) => ({ task: { ...task, subtasks: [] }, depth: 0, parentId: null, visible: true }))
  return { tasks: lines.length ? liftMilestones(tasks, isLine) : tasks, lines }
}

/** A filter picks tasks and leaves the lines, but for those of a project none of whose tasks it found. */
export function linesAmong(
  lines: FlatTask[],
  matching: FlatTask[],
  filtered: boolean,
  projectIdOf: (taskId: string) => string | undefined
): FlatTask[] {
  if (!filtered || !lines.length) return lines
  const projects = new Set(matching.map(({ task }) => projectIdOf(task.id)))
  return lines.filter(({ task }) => projects.has(projectIdOf(task.id)))
}

/**
 * Orders a line against a task of the same day, or null where the other rules decide. What is
 * due on the day belongs before the milestone, so with the latest first it comes after.
 */
export function compareToLine(a: Task, b: Task, isLine: (task: Task) => boolean, dir: SortDir): number | null {
  const [lineA, lineB] = [isLine(a), isLine(b)]
  if (lineA === lineB || a.due !== b.due) return null
  return lineA === (dir === 'asc') ? 1 : -1
}

/** The rows with the lines in their places. A heading goes on counting its milestones, but doesn't select them. */
export function drawLines<R extends FlatTask>(
  rows: (R | TableHeading)[],
  lineIds: ReadonlySet<string>
): (R | TableHeading | MilestoneLine)[] {
  if (!lineIds.size) return rows
  return rows.map((row) => {
    if ('group' in row) return { ...row, taskIds: row.taskIds.filter((id) => !lineIds.has(id)) }
    return lineIds.has(row.task.id) ? { line: row.task } : row
  })
}
