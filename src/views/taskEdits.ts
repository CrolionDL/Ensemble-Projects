import { Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type Project, type Task, findTaskById, t } from '@dotpm/core'

interface Dated {
  project: Project
  task: Task
  start: string
  due: string
}

/** Dates that an edit moved, with where they went. */
export interface MovedDates extends Dated {
  newStart: string
  newDue: string
}

/** The dates of a task, of everything waiting on it and of what was handed down, in any project: all that may move along. */
async function datesFrom(plugin: PMPlugin, project: Project, taskId: string): Promise<Dated[]> {
  const waiting = plugin.index.dependentsMap()
  const ids = new Set([taskId])
  for (const id of ids) {
    for (const next of waiting.get(id) ?? []) ids.add(next)
    for (const copy of plugin.index.copiesOf(id)) ids.add(copy.id)
  }
  const dated: Dated[] = []
  for (const id of ids) {
    const path = plugin.index.task(id)?.projectPath
    const owner = project.taskIndex.has(id) ? project : path ? await plugin.store.loadProjectByPath(path) : null
    const task = owner && findTaskById(owner, id)
    if (owner && task) dated.push({ project: owner, task, start: task.start, due: task.due })
  }
  return dated
}

/** Runs `edit` with the scheduling it calls for, and returns every date that moved. */
export async function trackDates(
  plugin: PMPlugin,
  project: Project,
  taskId: string,
  edit: () => Promise<void>
): Promise<MovedDates[]> {
  const before = await datesFrom(plugin, project, taskId)
  await edit()
  await plugin.store.scheduleAfterChange(project, taskId)
  return before
    .filter(({ task, start, due }) => task.start !== start || task.due !== due)
    .map((entry) => ({ ...entry, newStart: entry.task.start, newDue: entry.task.due }))
}

/** Puts moved dates back. Dates changed by hand since are left alone. */
export async function restoreDates(plugin: PMPlugin, moved: MovedDates[]): Promise<void> {
  for (const { project, task, start, due, newStart, newDue } of moved) {
    const current = findTaskById(project, task.id)
    if (current?.start !== newStart || current.due !== newDue) continue
    await plugin.store.updateTask(project, task.id, { start, due })
  }
}

/** Changes a task's dates or priority from a view, as one step to undo along with the dates that follow. */
export async function editTask(
  plugin: PMPlugin,
  project: Project,
  task: Task,
  patch: Partial<Pick<Task, 'start' | 'due' | 'priority'>>,
  onRefresh: () => Promise<void>
): Promise<void> {
  const { priority } = task
  let moved: MovedDates[] = []
  const apply = async (): Promise<void> => {
    moved = await trackDates(plugin, project, task.id, () => plugin.store.updateTask(project, task.id, patch))
  }
  try {
    await apply()
  } catch (error) {
    new Notice(t('gantt.saveDateFailed'))
    console.error('Ensemble Projects: could not save the change', error)
    await onRefresh()
    return
  }
  plugin.pushUndo({
    undo: async () => {
      await restoreDates(plugin, moved)
      if (patch.priority !== undefined) await plugin.store.updateTask(project, task.id, { priority })
      await onRefresh()
    },
    redo: async () => {
      await apply()
      await onRefresh()
    }
  })
  await onRefresh()
}
