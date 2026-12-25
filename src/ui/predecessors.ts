import { t } from '@dotpm/core'
import type { PredecessorSummary } from '#store'

/** How far the tasks a milestone waits on are. It says nothing about the milestone itself, whose status does. */
export function predecessorText({ done, total, percent }: PredecessorSummary): string {
  return t('milestone.predecessors', { done, total, percent })
}

/** The ones still open, by name. Empty once there are none. */
export function openPredecessorsText({ open }: PredecessorSummary): string {
  return open.length
    ? t('milestone.openPredecessors', { names: open.map((task) => task.title).join(t('milestone.separator')) })
    : ''
}
