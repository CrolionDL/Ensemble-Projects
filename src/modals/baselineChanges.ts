import { type BaselineTask, daysBetween, t, tn } from '@dotpm/core'

/** Tasks of an earlier version, by id. */
export type EarlierTasks = Map<string, BaselineTask>

export const byId = (tasks: readonly BaselineTask[]): EarlierTasks => new Map(tasks.map((task) => [task.id, task]))

/** Days the finish moved by since the version before. Null where only one of the two has a date. */
export function movedBy(task: BaselineTask, before: EarlierTasks): number | null {
  const then = before.get(task.id)
  if (!then || then.due === task.due) return 0
  return then.due && task.due ? daysBetween(then.due, task.due) : null
}

export const daysText = (days: number): string =>
  days > 0 ? tn('plan.daysLate', days) : tn('baseline.daysEarlier', -days)

export function changeText(task: BaselineTask, before: EarlierTasks): string {
  if (!before.has(task.id)) return t('baseline.added')
  const days = movedBy(task, before)
  if (days === null) return t('baseline.dateChanged')
  return days === 0 ? '—' : daysText(days)
}

export interface BaselineChanges {
  moved: number
  added: number
  dropped: BaselineTask[]
}

export function compareTasks(tasks: readonly BaselineTask[], before: EarlierTasks): BaselineChanges {
  const kept = new Set(tasks.map((task) => task.id))
  return {
    moved: tasks.filter((task) => movedBy(task, before) !== 0).length,
    added: tasks.filter((task) => !before.has(task.id)).length,
    dropped: [...before.values()].filter((task) => !kept.has(task.id))
  }
}

/** The first and last day of a set of tasks. Empty without dates. */
export function spanOfTasks(tasks: readonly BaselineTask[]): { start: string; finish: string } {
  const days = tasks.flatMap((task) => [task.start, task.due]).filter(Boolean)
  const dues = tasks.map((task) => task.due).filter(Boolean)
  return {
    start: days.reduce((a, b) => (b < a ? b : a), days[0] ?? ''),
    finish: dues.reduce((a, b) => (b > a ? b : a), '')
  }
}

export function renderTaskName(cell: HTMLElement, task: BaselineTask): void {
  if (task.type === 'milestone') {
    cell.createSpan({ cls: `pm-baseline-stone${task.key ? ' pm-baseline-stone--key' : ''}` })
  }
  cell.createSpan({ text: task.title })
}
