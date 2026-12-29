import type PMPlugin from '#main'
import { type Project, type Task, findTaskById, flattenTasks, t, tn } from '@dotpm/core'
import { confirmDialog } from './ModalFactory'

const MAX_TITLES = 5

export interface DeletionGroup {
  project: Project
  taskIds: string[]
}

/** The tasks asked for, leaving out any under another of them. */
function rootsOf(tasks: Task[]): Task[] {
  const under = new Set(tasks.flatMap((task) => flattenTasks(task.subtasks).map((flat) => flat.task.id)))
  return tasks.filter((task) => !under.has(task.id))
}

/**
 * The one question every way of deleting tasks asks first. `hidden` of them aren't in the list
 * as it stands. Answers what was agreed to, a signature for each group to delete with, or null.
 */
export async function confirmDeleteTasks(
  plugin: Pick<PMPlugin, 'app' | 'store'>,
  groups: DeletionGroup[],
  hidden = 0
): Promise<string[] | null> {
  const scopes = []
  for (const { project, taskIds } of groups) scopes.push(await plugin.store.deletionScope(project, taskIds))
  const roots = groups.flatMap(({ project, taskIds }) =>
    rootsOf(taskIds.flatMap((id) => findTaskById(project, id) ?? []))
  )
  if (!roots.length) return null
  const subtasks = flattenTasks(roots).length - roots.length
  const attachments = scopes.reduce((sum, scope) => sum + scope.attachments, 0)
  const more = roots.length - MAX_TITLES
  const names = roots.slice(0, MAX_TITLES).map(({ title }) => t('task.quoted', { title }))
  const lines = [
    roots.length === 1
      ? t('task.deleteConfirm', { title: roots[0].title })
      : tn('table.deleteTasksConfirm', roots.length),
    ...(roots.length > 1 ? names : []),
    ...(more > 0 ? [tn('task.andMore', more)] : []),
    ...(subtasks ? [tn('task.deleteSubtasks', subtasks)] : []),
    ...(attachments ? [tn('task.deleteAttachments', attachments)] : []),
    ...(hidden ? [tn('task.deleteHidden', hidden)] : []),
    t('task.deleteWhere')
  ]
  return (await confirmDialog(plugin.app, lines.join('\n'))) ? scopes.map(({ signature }) => signature) : null
}
