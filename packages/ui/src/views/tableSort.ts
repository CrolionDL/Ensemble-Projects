import {
  type Task,
  type TaskPriority,
  type StatusConfig,
  type PriorityConfig,
  type SortRule,
  displayName,
  locale,
  statusSortOrder
} from '@dotpm/core'

/** Compares by each rule in turn; a tie on every rule keeps the stored order. */
export function compareTasks(
  a: Task,
  b: Task,
  sort: SortRule[],
  statuses: StatusConfig[] = [],
  priorities: PriorityConfig[] = [],
  progressOf: (task: Task) => number = (task) => task.progress
): number {
  for (const rule of sort) {
    const result = compareBy(a, b, rule, statuses, priorities, progressOf)
    if (result !== 0) return result
  }
  return 0
}

/** The tasks with each level sorted on its own, so that subtasks stay with their parent. */
export function sortTaskTree(tasks: Task[], compare: (a: Task, b: Task) => number): Task[] {
  return tasks
    .map((task) => (task.subtasks.length ? { ...task, subtasks: sortTaskTree(task.subtasks, compare) } : task))
    .sort(compare)
}

function compareBy(
  a: Task,
  b: Task,
  rule: SortRule,
  statuses: StatusConfig[],
  priorities: PriorityConfig[],
  progressOf: (task: Task) => number
): number {
  const dir = rule.dir === 'asc' ? 1 : -1
  switch (rule.key) {
    case 'title':
      return dir * a.title.localeCompare(b.title, locale())
    case 'status':
      return dir * (statusSortOrder(a.status, statuses) - statusSortOrder(b.status, statuses))
    case 'priority':
      return dir * (priorityOrder(a.priority, priorities) - priorityOrder(b.priority, priorities))
    case 'start': {
      // A milestone often has only its date. Whichever way the dates run, a task with neither comes last.
      const [from, to] = [a.start || a.due, b.start || b.due]
      return from && to ? dir * from.localeCompare(to) : Number(!from) - Number(!to)
    }
    case 'due':
      return dir * (a.due || 'zzz').localeCompare(b.due || 'zzz')
    case 'assignees':
      return dir * displayName(a.assignees[0] ?? '').localeCompare(displayName(b.assignees[0] ?? ''), locale())
    case 'progress':
      return dir * (progressOf(a) - progressOf(b))
    default:
      return 0
  }
}

function priorityOrder(p: TaskPriority, priorities: PriorityConfig[]): number {
  const idx = priorities.findIndex((cfg) => cfg.id === p)
  return idx >= 0 ? idx : 999
}
