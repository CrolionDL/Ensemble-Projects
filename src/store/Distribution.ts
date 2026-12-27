import { type Project, type Task, findTaskById, getDefaultPriorityId, getDefaultStatusId, makeTask } from '@dotpm/core'
import type { TaskSource } from './TaskSource'
import type { VaultIndex } from './VaultIndex'

/** What a task handed down has in common with the one it came from. The rest is the sub-project's own. */
export const SHARED_FIELDS = ['title', 'description', 'type', 'priority', 'start', 'due'] as const
export type SharedField = (typeof SHARED_FIELDS)[number]
export type SharedChanges = Partial<Pick<Task, SharedField>>

/** Who answers for a project: its owners, or its members while it names none. */
export function projectOwners({ owners, teamMembers }: Pick<Project, 'owners' | 'teamMembers'>): string[] {
  return owners?.length ? owners : teamMembers
}

interface Deps {
  store: TaskSource
  index: VaultIndex
}

/** The shared fields as `target` can hold them: a subtask stands on its own there, and priorities may differ. */
function sharedValues(store: TaskSource, source: Task, target: Project): SharedChanges {
  const { title, description, type, priority, start, due } = source
  const known = store.configFor(target).priorities.some(({ id }) => id === priority)
  return {
    title,
    description,
    type: type === 'subtask' ? 'task' : type,
    ...(known ? { priority } : {}),
    // A task without dates leaves the sub-project to set its own.
    ...(start && type !== 'milestone' ? { start } : {}),
    ...(due ? { due } : {})
  }
}

/**
 * Writes a task into each project at `paths`, for its owners to do. One that has it already is
 * skipped. Returns the projects that couldn't take it, for holding another task of that name.
 */
export async function distributeTask(
  { store, index }: Deps,
  project: Project,
  source: Task,
  paths: string[]
): Promise<Project[]> {
  const refused: Project[] = []
  let added = false
  await store.loadTaskBody(source)
  // Links to the source from other projects are short while its name is the only one. The tasks
  // below take that name too, so those links are written again once they are there.
  const waiting: { project: Project; task: Task }[] = []
  for (const id of index.dependentsMap().get(source.id) ?? []) {
    const path = index.task(id)?.projectPath
    const other = path && path !== project.filePath ? await store.loadProjectByPath(path) : null
    const task = other && findTaskById(other, id)
    if (other && task) waiting.push({ project: other, task })
  }
  const taken = new Set(index.copiesOf(source.id).map((copy) => copy.projectPath))
  for (const path of paths) {
    if (taken.has(path) || path === project.filePath) continue
    const target = await store.loadProjectByPath(path)
    if (!target) continue
    const { statuses, priorities } = store.configFor(target)
    const copy = makeTask({
      status: getDefaultStatusId(statuses),
      priority: getDefaultPriorityId(priorities),
      start: '',
      due: '',
      ...sharedValues(store, source, target),
      assignees: [...projectOwners(target)],
      distributedFrom: source.id
    })
    if (store.findTaskFileConflict(target, copy)) refused.push(target)
    else {
      await store.insertTask(target, copy)
      added = true
    }
  }
  if (added) {
    for (const entry of waiting) {
      await store.updateTask(entry.project, entry.task.id, { dependencies: [...entry.task.dependencies] })
    }
  }
  return refused
}

export interface CopyUpdate {
  project: Project
  copy: Task
  /** What the source has changed since, or the sub-project has. */
  changes: SharedChanges
}

/** What each task handed down from `source` would change to, to be like it again. */
export async function copyUpdates({ store, index }: Deps, source: Task): Promise<CopyUpdate[]> {
  await store.loadTaskBody(source)
  const updates: CopyUpdate[] = []
  for (const { id, projectPath } of index.copiesOf(source.id)) {
    const project = projectPath ? await store.loadProjectByPath(projectPath) : null
    const copy = project && findTaskById(project, id)
    if (!project || !copy) continue
    await store.loadTaskBody(copy)
    const values = sharedValues(store, source, project)
    const changes = Object.fromEntries(
      Object.entries(values).filter(([field, value]) => copy[field as SharedField].trim() !== value.trim())
    ) as SharedChanges
    updates.push({ project, copy, changes })
  }
  return updates.sort((a, b) => a.project.title.localeCompare(b.project.title))
}

/** Applies one update. False when the new name is another task's in that project; nothing is written then. */
export async function applyCopyUpdate(store: TaskSource, { project, copy, changes }: CopyUpdate): Promise<boolean> {
  if (changes.title !== undefined && store.findTaskFileConflict(project, { ...copy, title: changes.title })) {
    return false
  }
  await store.updateTask(project, copy.id, changes)
  if (changes.start !== undefined || changes.due !== undefined) await store.scheduleAfterChange(project, copy.id)
  return true
}
