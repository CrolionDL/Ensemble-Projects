import type PMPlugin from '#main'
import { type Project, findTaskById, t } from '@dotpm/core'
import type { ProjectScope } from '#store'
import { type MovedDates, restoreDates, trackDates } from '../taskEdits'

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
  let moved: MovedDates[] = []
  const add = async (): Promise<void> => {
    moved = await trackDates(plugin, project, to, () => write(true))
  }
  const remove = async (): Promise<void> => {
    await write(false)
    await restoreDates(plugin, moved)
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
