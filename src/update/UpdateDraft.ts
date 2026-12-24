import type { Task } from '@dotpm/core'

export const UPDATE_FIELDS = ['progress', 'status', 'due'] as const
export type UpdateField = (typeof UPDATE_FIELDS)[number]
export type UpdateValues = Partial<Pick<Task, UpdateField>>

export interface DraftEntry {
  projectId: string
  taskId: string
  /** As last seen, to name the change once its task is gone. */
  projectTitle: string
  taskTitle: string
  /** What the note said when each value was first changed. */
  base: UpdateValues
  next: UpdateValues
}

/** Local to this device and vault, so neither a note nor the plugin's settings carry it. */
export const DRAFT_KEY = 'ensemble-projects-update-draft'

const keyOf = (projectId: string, taskId: string): string => JSON.stringify([projectId, taskId])

function readValues(raw: unknown): UpdateValues {
  const r = (raw ?? {}) as Record<string, unknown>
  const values: UpdateValues = {}
  if (typeof r.progress === 'number') values.progress = r.progress
  if (typeof r.status === 'string') values.status = r.status
  if (typeof r.due === 'string') values.due = r.due
  return values
}

/**
 * Changes made on the update page and not written yet. It outlives the page, which
 * Obsidian closes without asking, and through `persist` a restart as well.
 */
export class UpdateDraft {
  private byTask = new Map<string, DraftEntry>()

  constructor(
    saved: unknown = null,
    private persist: (entries: DraftEntry[] | null) => void = () => {}
  ) {
    if (!Array.isArray(saved)) return
    for (const raw of saved) {
      const r = (raw ?? {}) as Record<string, unknown>
      if (typeof r.projectId !== 'string' || typeof r.taskId !== 'string') continue
      const base = readValues(r.base)
      const next = readValues(r.next)
      for (const field of UPDATE_FIELDS) {
        if (base[field] === undefined || next[field] === undefined) this.unset(base, next, field)
      }
      if (!Object.keys(next).length) continue
      this.byTask.set(keyOf(r.projectId, r.taskId), {
        projectId: r.projectId,
        taskId: r.taskId,
        projectTitle: typeof r.projectTitle === 'string' ? r.projectTitle : '',
        taskTitle: typeof r.taskTitle === 'string' ? r.taskTitle : '',
        base,
        next
      })
    }
  }

  private unset(base: UpdateValues, next: UpdateValues, field: UpdateField): void {
    Reflect.deleteProperty(base, field)
    Reflect.deleteProperty(next, field)
  }

  private changed(): void {
    this.persist(this.byTask.size ? this.entries() : null)
  }

  entries(): DraftEntry[] {
    return [...this.byTask.values()]
  }

  get(projectId: string, taskId: string): DraftEntry | undefined {
    return this.byTask.get(keyOf(projectId, taskId))
  }

  /** Changed values, not tasks. */
  get count(): number {
    return this.entries().reduce((sum, entry) => sum + Object.keys(entry.next).length, 0)
  }

  /** Setting a value back to what the note says takes the change away. */
  set<K extends UpdateField>(
    project: { id: string; title: string },
    task: Pick<Task, 'id' | 'title' | UpdateField>,
    field: K,
    value: Task[K]
  ): void {
    const key = keyOf(project.id, task.id)
    const entry = this.byTask.get(key) ?? {
      projectId: project.id,
      taskId: task.id,
      projectTitle: project.title,
      taskTitle: task.title,
      base: {},
      next: {}
    }
    this.byTask.set(key, entry)
    if (task[field] === value) this.unset(entry.base, entry.next, field)
    else {
      const base: UpdateValues = { [field]: task[field], ...entry.base }
      entry.base = base
      entry.next = { ...entry.next, [field]: value }
    }
    if (!Object.keys(entry.next).length) this.byTask.delete(key)
    this.changed()
  }

  /** Keeps the change over a value the note has taken since. */
  rebase(entry: DraftEntry, field: UpdateField, current: Task[UpdateField]): void {
    entry.base = { ...entry.base, [field]: current }
    this.changed()
  }

  drop(projectId: string, taskId: string, field?: UpdateField): void {
    const key = keyOf(projectId, taskId)
    const entry = this.byTask.get(key)
    if (!entry) return
    if (field) this.unset(entry.base, entry.next, field)
    if (!field || !Object.keys(entry.next).length) this.byTask.delete(key)
    this.changed()
  }

  clear(): void {
    this.byTask.clear()
    this.changed()
  }
}
