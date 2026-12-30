import { type Task, isKeyMilestone, t } from '@dotpm/core'
import { setTooltip } from '#platform'

/** On whatever draws a milestone of the project above: gives its mark and line the color those have. */
export const PARENT_MILESTONE = 'pm-milestone--parent'

/** The diamond a milestone has everywhere else, ringed for a key one. */
export function renderMilestoneMark(parent: HTMLElement, task: Task): void {
  const key = isKeyMilestone(task)
  const mark = parent.createSpan('pm-milestone-mark')
  mark.toggleClass('pm-milestone-mark--key', key)
  mark.setAttr('role', 'img')
  setTooltip(mark, t(key ? 'plan.keyMilestone' : 'taskForm.typeMilestone'))
}
