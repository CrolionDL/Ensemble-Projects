import { type Task, isKeyMilestone, t } from '@dotpm/core'
import { setTooltip } from '#platform'

/** The diamond a milestone has everywhere else, ringed for a key one. */
export function renderMilestoneMark(parent: HTMLElement, task: Task): void {
  const key = isKeyMilestone(task)
  const mark = parent.createSpan('pm-milestone-mark')
  mark.toggleClass('pm-milestone-mark--key', key)
  mark.setAttr('role', 'img')
  setTooltip(mark, t(key ? 'plan.keyMilestone' : 'taskForm.typeMilestone'))
}
