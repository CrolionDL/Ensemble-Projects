import type { ResolvedProjectConfig, Task } from '../types'
import { t } from '../i18n'
import { type ProgressContext, type ProgressTask, progressChoices, progressSource } from './Progress'

/** An error whose message is written for the reader, to be shown as it is. */
export class ReadableError extends Error {}

/** Why a task doesn't take a value: its project has no such option, or its progress isn't typed in. */
export type RefusedEdit = 'status' | 'priority' | 'field' | 'progress-fixed' | 'progress-step'

type EditConfig = Pick<ResolvedProjectConfig, 'statuses' | 'priorities' | 'customFields'> & ProgressContext

/**
 * Checks an edit against the rules of the project the task is in, whichever view it is made
 * from. What the task holds already is never held against it, however it got there.
 */
export function refusedEdit(task: Task, patch: Partial<Task>, config: EditConfig): RefusedEdit | null {
  const known = (list: { id: string }[], id: string): boolean => list.some((entry) => entry.id === id)
  const { status, priority, customFields, progress } = patch
  if (status !== undefined && status !== task.status && !known(config.statuses, status)) return 'status'
  if (priority !== undefined && priority !== task.priority && !known(config.priorities, priority)) return 'priority'
  const added = Object.keys(customFields ?? {}).filter((id) => !(id in task.customFields))
  if (added.some((id) => !known(config.customFields, id))) return 'field'
  if (progress === undefined || progress === task.progress) return null
  const after = { ...task, ...patch }
  if (progressSource(after, config) !== 'own') return 'progress-fixed'
  return progressChoices(after, config).includes(progress) ? null : 'progress-step'
}

/** Why a task's progress can't be typed in. Undefined where it can. */
export function progressFixedReason(task: ProgressTask, ctx: ProgressContext): string | undefined {
  const source = progressSource(task, ctx)
  if (source === 'own') return undefined
  if (source === 'copies') return t('progress.fromCopies')
  if (source === 'by-date') return t('progress.fromDates')
  return t(source === 'done' ? 'progress.fromStatus' : 'progress.fromSubtasks')
}

export function refusedEditText(reason: RefusedEdit, task: Task, config: EditConfig): string {
  if (reason === 'progress-fixed') return progressFixedReason(task, config) ?? t('progress.fromStatus')
  return t(`edit.refused.${reason}`)
}
