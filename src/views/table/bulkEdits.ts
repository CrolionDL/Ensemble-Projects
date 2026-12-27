import {
  type Project,
  type ResolvedProjectConfig,
  type Task,
  duePatch,
  findTaskById,
  refusedEdit,
  refusedEditText
} from '@dotpm/core'

/** A change made to every picked task, to be judged by each task's own project. */
export type BulkEdit = Pick<Partial<Task>, 'status' | 'priority' | 'progress' | 'due'>

export interface BulkPlan {
  jobs: { project: Project; patches: Map<string, Partial<Task>> }[]
  taken: number
  skipped: { task: Task; reason: string }[]
  /** Tasks whose start would lie past the new due date, and moves along with it. */
  startsMoved: Task[]
}

/** What a bulk edit would do, task by task, before any of it is done. */
export function planBulkEdit(
  groups: { project: Project; taskIds: string[] }[],
  edit: BulkEdit,
  configFor: (project: Project) => ResolvedProjectConfig
): BulkPlan {
  const plan: BulkPlan = { jobs: [], taken: 0, skipped: [], startsMoved: [] }
  for (const { project, taskIds } of groups) {
    const config = configFor(project)
    const patches = new Map<string, Partial<Task>>()
    for (const id of taskIds) {
      const task = findTaskById(project, id)
      if (!task) continue
      const patch = edit.due === undefined ? edit : { ...edit, ...duePatch(task, edit.due) }
      const refused = refusedEdit(task, patch, config)
      if (refused) {
        plan.skipped.push({ task, reason: refusedEditText(refused, task, config) })
        continue
      }
      if ('start' in patch) plan.startsMoved.push(task)
      patches.set(id, patch)
    }
    plan.taken += patches.size
    if (patches.size) plan.jobs.push({ project, patches })
  }
  return plan
}
