import type PMPlugin from '#main'
import { type Project, type Task, findTaskById, t } from '@dotpm/core'
import type { ProjectScope } from '#store'

/** Finish to start: `to` waits for `from`. */
export interface TaskLink {
  from: string
  to: string
}

/** Why a link can't be made, in words. Null when it can. */
export function linkProblem(plugin: PMPlugin, scope: ProjectScope, { from, to }: TaskLink): string | null {
  const successor = scope.taskById(to)
  if (!successor || !scope.taskById(from)) return t('gantt.linkGone')
  if (successor.dependencies.includes(from)) return t('gantt.linkExists')
  return from === to || plugin.index.wouldCreateCycle(to, from) ? t('gantt.linkCycle') : null
}

interface Dated {
  project: Project
  task: Task
  start: string
  due: string
}

/** The dates of a task and of everything waiting on it, in any project: all that scheduling may move. */
async function datesFrom(plugin: PMPlugin, project: Project, taskId: string): Promise<Dated[]> {
  const waiting = plugin.index.dependentsMap()
  const ids = new Set([taskId])
  for (const id of ids) for (const next of waiting.get(id) ?? []) ids.add(next)
  const dated: Dated[] = []
  for (const id of ids) {
    const path = plugin.index.task(id)?.projectPath
    const owner = project.taskIndex.has(id) ? project : path ? await plugin.store.loadProjectByPath(path) : null
    const task = owner && findTaskById(owner, id)
    if (owner && task) dated.push({ project: owner, task, start: task.start, due: task.due })
  }
  return dated
}

/**
 * Adds or removes one dependency as an undoable step. Adding one may move dates further
 * down, and undoing it puts those back too. Removing one moves nothing.
 */
export async function setLink(
  plugin: PMPlugin,
  project: Project,
  { from, to }: TaskLink,
  linked: boolean,
  onRefresh: () => Promise<void>
): Promise<void> {
  const { store } = plugin
  const write = async (add: boolean): Promise<void> => {
    const others = (findTaskById(project, to)?.dependencies ?? []).filter((id) => id !== from)
    await store.updateTask(project, to, { dependencies: add ? [...others, from] : others })
  }
  let moved: (Dated & { newStart: string; newDue: string })[] = []
  const add = async (): Promise<void> => {
    const before = await datesFrom(plugin, project, to)
    await write(true)
    await store.scheduleAfterChange(project, to)
    moved = before
      .filter(({ task, start, due }) => task.start !== start || task.due !== due)
      .map((entry) => ({ ...entry, newStart: entry.task.start, newDue: entry.task.due }))
  }
  const remove = async (): Promise<void> => {
    await write(false)
    for (const { project: owner, task, start, due, newStart, newDue } of moved) {
      // Dates changed by hand since are left alone.
      const current = findTaskById(owner, task.id)
      if (current?.start !== newStart || current.due !== newDue) continue
      await store.updateTask(owner, task.id, { start, due })
    }
    moved = []
  }

  const [apply, revert] = linked ? [add, remove] : [remove, () => write(true)]
  await apply()
  plugin.pushUndo({
    undo: async () => {
      await revert()
      await onRefresh()
    },
    redo: async () => {
      await apply()
      await onRefresh()
    }
  })
  await onRefresh()
}
