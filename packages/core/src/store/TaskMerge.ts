import type { Task } from '../types'

/** A field changed both here and in the note since it was opened, to different values. */
export interface EditConflict {
  taskId: string
  taskTitle: string
  /** `removed`: taken off here, changed there. `gone`: changed here, no longer there. */
  kind: 'field' | 'removed' | 'gone'
  field?: keyof Task
  mine?: unknown
  theirs?: unknown
}

export type ConflictChoice = 'mine' | 'theirs'

/** Set by a save or by where the note is, never typed in. */
const NOT_EDITED = new Set<keyof Task>(['id', 'subtasks', 'filePath', 'createdAt', 'updatedAt', 'archived'])

const text = (value: unknown): string => JSON.stringify(value ?? null)

function editedFields(base: Task, draft: Task): (keyof Task)[] {
  const keys = new Set([...Object.keys(base), ...Object.keys(draft)] as (keyof Task)[])
  return [...keys].filter((key) => !NOT_EDITED.has(key) && text(base[key]) !== text(draft[key]))
}

function mergeFields(
  base: Task,
  draft: Task,
  live: Task,
  prefer: ConflictChoice,
  conflicts: EditConflict[]
): Partial<Task> {
  const patch: Partial<Task> = {}
  for (const field of editedFields(base, draft)) {
    const [mine, theirs] = [text(draft[field]), text(live[field])]
    if (theirs !== text(base[field]) && theirs !== mine) {
      conflicts.push({
        taskId: live.id,
        taskTitle: live.title,
        kind: 'field',
        field,
        mine: draft[field],
        theirs: live[field]
      })
      if (prefer === 'theirs') continue
    }
    Object.assign(patch, { [field]: draft[field] })
  }
  return patch
}

/**
 * Whether a task, or anything under it, is no longer what it was. Text that wasn't read when
 * the copy was taken is empty in it, and then says nothing.
 */
function changedSince(base: Task, live: Task): boolean {
  if (editedFields(base, live).some((field) => field !== 'description' || base.description)) return true
  const before = new Map(base.subtasks.map((sub) => [sub.id, sub]))
  return live.subtasks.some((sub) => {
    const known = before.get(sub.id)
    return !known || changedSince(known, sub)
  })
}

const isEdited = (base: Task, draft: Task): boolean =>
  editedFields(base, draft).length > 0 ||
  base.subtasks.length !== draft.subtasks.length ||
  draft.subtasks.some((sub) => {
    const known = base.subtasks.find((entry) => entry.id === sub.id)
    return !known || isEdited(known, sub)
  })

function mergeSubtasks(
  base: Task[],
  draft: Task[],
  live: Task[],
  prefer: ConflictChoice,
  conflicts: EditConflict[]
): Task[] {
  const before = new Map(base.map((task) => [task.id, task]))
  const edited = new Map(draft.map((task) => [task.id, task]))
  const merged: Task[] = []
  for (const task of live) {
    const was = before.get(task.id)
    const mine = edited.get(task.id)
    // Added elsewhere since: nothing here ever said to take it away.
    if (!was) merged.push(task)
    else if (mine) {
      const patch = mergeFields(was, mine, task, prefer, conflicts)
      const subtasks = mergeSubtasks(was.subtasks, mine.subtasks, task.subtasks, prefer, conflicts)
      merged.push({ ...task, ...patch, subtasks })
    } else if (changedSince(was, task)) {
      conflicts.push({ taskId: task.id, taskTitle: task.title, kind: 'removed' })
      if (prefer === 'theirs') merged.push(task)
    }
  }
  const there = new Set(live.map((task) => task.id))
  for (const task of draft) {
    if (there.has(task.id)) continue
    const was = before.get(task.id)
    if (!was) merged.push(task)
    // Deleted or moved since. Written again under its id, it could end up in two places.
    else if (isEdited(was, task)) conflicts.push({ taskId: task.id, taskTitle: task.title, kind: 'gone' })
  }
  return merged
}

/**
 * What saving an edited copy should write: `base` is the task as the copy was taken, `live`
 * as it is now. Only what was changed on the copy is in the patch, and of the subtasks only
 * those taken off it are missing.
 */
export function mergeEdits(
  base: Task,
  draft: Task,
  live: Task,
  prefer: ConflictChoice = 'mine'
): { patch: Partial<Task>; conflicts: EditConflict[] } {
  const conflicts: EditConflict[] = []
  const patch = mergeFields(base, draft, live, prefer, conflicts)
  if (text(base.subtasks) !== text(draft.subtasks)) {
    patch.subtasks = mergeSubtasks(base.subtasks, draft.subtasks, live.subtasks, prefer, conflicts)
  }
  return { patch, conflicts }
}
