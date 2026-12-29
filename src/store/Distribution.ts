import {
  type Project,
  type Task,
  findTaskById,
  getDefaultPriorityId,
  getDefaultStatusId,
  isTerminalStatus,
  makeTask
} from '@dotpm/core'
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
function sharedValues(store: Pick<TaskSource, 'configFor'>, source: Task, target: Project): SharedChanges {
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

/** A task's shared fields at one moment. The description is left out while it hasn't been read. */
export type SharedValues = Pick<Task, 'title' | 'type' | 'priority' | 'start' | 'due'> & { description?: string }

/** What following its source changes in one task handed down, and whether it has values of its own that stay. */
export interface Following {
  changes: SharedChanges
  kept: boolean
}

/**
 * What `copy` takes over of an edit that turned `before` into `source`. A field follows only
 * while it still says what the source said; one the sub-project changed is its own. One that
 * is finished or put away only takes the new name.
 */
export function followSource(
  store: Pick<TaskSource, 'configFor'>,
  before: SharedValues,
  source: Task,
  copy: Task,
  target: Project
): Following {
  const values = sharedValues(store, source, target)
  const settled = copy.archived === true || isTerminalStatus(copy.status, store.configFor(target).statuses)
  const changes: SharedChanges = {}
  let kept = false
  for (const field of SHARED_FIELDS) {
    const [was, now] = [before[field], values[field]]
    if (was === undefined || now === undefined || was === source[field]) continue
    if (settled && field !== 'title') continue
    const mine = copy[field].trim()
    if (mine === now.trim()) continue
    const old = field === 'type' && was === 'subtask' ? 'task' : was
    if (mine === old.trim()) Object.assign(changes, { [field]: now })
    else kept = true
  }
  const start = changes.start ?? copy.start
  const due = changes.due ?? copy.due
  if ((changes.start !== undefined || changes.due !== undefined) && start && due && start > due) {
    // One date moved past the other, which the sub-project set itself.
    delete changes.start
    delete changes.due
    kept = true
  }
  return { changes, kept }
}

/** What came of the tasks handed down after their sources were edited. */
export interface FollowReport {
  updated: number
  /** Tasks with values of their own that were left as they are. */
  kept: number
  /** Projects where another task has the new name. */
  refused: string[]
  /** Projects whose task couldn't be written. */
  failed: string[]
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
