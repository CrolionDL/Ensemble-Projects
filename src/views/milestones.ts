import {
  type FlatTask,
  type MilestoneMode,
  type Task,
  type TaskQuery,
  applyTaskFilterFlat,
  flattenTasks,
  formatDateLong,
  getStatusConfig,
  t
} from '@dotpm/core'
import { type SplitTasks, PARENT_MILESTONE, setTooltip, splitMilestones } from '@dotpm/ui'
import type { ProjectScope } from '#store'

/** How a view shows the milestones of what it lists, and those of the project above. */
export interface MilestoneShow {
  own: MilestoneMode
  parents: MilestoneMode
}

export const MILESTONE_ROWS: MilestoneShow = { own: 'rows', parents: 'hidden' }

/** Whether a milestone divides the view rather than being listed in it. */
export const isDivider =
  (scope: ProjectScope, show: MilestoneShow) =>
  (milestone: Task): boolean =>
    (scope.isParents(milestone.id) ? show.parents : show.own) === 'lines'

/**
 * What a view adds from the project above, when that isn't in view itself: the milestones it
 * lists, narrowed down by the filter as its tasks are, and those that divide it.
 */
export function parentMilestones(
  scope: ProjectScope,
  show: MilestoneShow,
  query: TaskQuery,
  context: Parameters<typeof applyTaskFilterFlat>[2],
  divides: (milestone: Task) => boolean = isDivider(scope, show)
): { listed: FlatTask[]; lines: FlatTask[] } {
  if (show.parents === 'hidden') return { listed: [], lines: [] }
  const { showArchived } = query.filter
  const split: SplitTasks = splitMilestones(scope.parentMilestones(showArchived), showArchived, divides)
  // Hiding is for what the view lists by itself.
  const listed = applyTaskFilterFlat(flattenTasks(split.tasks), { ...query, hideMilestones: false }, context)
  return { listed, lines: split.lines }
}

/** Gives what shows a milestone of the project above its color, and its mark the name of that project. */
export function markParents(el: HTMLElement, scope: ProjectScope): void {
  el.addClass(PARENT_MILESTONE)
  const mark = el.querySelector<HTMLElement>('.pm-milestone-mark')
  if (mark && scope.parent) setTooltip(mark, t('milestones.ofParent', { title: scope.parent.title }))
}

/** A milestone in one line, for a tooltip: its name, project, status and date. */
export function describeMilestone(task: Task, scope: ProjectScope): string {
  const status = getStatusConfig(scope.configOf(task.id).statuses, task.status)?.label ?? task.status
  return [task.title, scope.projectOf(task.id)?.title, status, formatDateLong(task.due)].filter(Boolean).join(' · ')
}
