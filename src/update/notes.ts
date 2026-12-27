import { type App, TFile } from 'obsidian'
import {
  type Project,
  type Task,
  TASK_FRONTMATTER_KEY,
  findTaskById,
  flattenTasks,
  hydrateTaskFromFile,
  parseFrontmatter
} from '@dotpm/core'
import { refListToIds } from '#store/refs'

/** What a task save writes from memory. The rest is the tree's, the body's, or not ours. */
const WRITTEN = [
  'title',
  'type',
  'status',
  'priority',
  'start',
  'due',
  'progress',
  'completed',
  'assignees',
  'tags',
  'dependencies',
  'recurrence',
  'timeEstimate',
  'timeLogs',
  'progressWeight',
  'progressScale',
  'progressCeiling',
  'progressMode',
  'checkEvery',
  'checkedOn',
  'customFields'
] as const satisfies (keyof Task)[]

const SETTLE_MS = 350

/** The task as its note has it on disk, past every cache. Null when the note can't be read as one. */
export async function readTaskNote(app: App, project: Project, path: string): Promise<Task | null> {
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  const parsed = parseFrontmatter(await app.vault.read(file))
  if (parsed.kind !== 'frontmatter' || parsed.frontmatter[TASK_FRONTMATTER_KEY] !== true) return null
  const { task } = hydrateTaskFromFile(parsed.frontmatter, '', path)
  const idByPath = new Map(
    flattenTasks(project.tasks).flatMap(({ task: known }) => (known.filePath ? [[known.filePath, known.id]] : []))
  )
  task.dependencies = refListToIds(app, task.dependencies, path, idByPath)
  return task
}

const differs = (a: Task, b: Task): boolean =>
  WRITTEN.some((key) => JSON.stringify(a[key] ?? null) !== JSON.stringify(b[key] ?? null))

/**
 * Brings the loaded project level with its task notes. The store follows edits made
 * elsewhere after a delay, and leaves out one made within seconds of its own write, and it
 * writes a task's properties whole: saving before it has caught up would undo that edit.
 * Answers the ids of tasks whose note can't be read, which must not be written.
 */
export async function catchUpWithNotes(app: App, project: Project): Promise<Set<string>> {
  const unreadable = new Set<string>()
  const read = async (tasks: Task[]): Promise<[Task, Task][]> => {
    const fresh = await Promise.all(tasks.map((task) => readTaskNote(app, project, task.filePath ?? '')))
    return fresh.flatMap((note, i): [Task, Task][] => {
      const task = tasks[i]
      if (note?.id !== task.id) {
        unreadable.add(task.id)
        return []
      }
      return differs(task, note) ? [[task, note]] : []
    })
  }
  const behind = await read(flattenTasks(project.tasks).map(({ task }) => task))
  if (!behind.length) return unreadable
  // A save of ours may be on its way to the note rather than the note being ahead.
  await new Promise((resolve) => window.setTimeout(resolve, SETTLE_MS))
  const live = behind.flatMap(([task]) => findTaskById(project, task.id) ?? [])
  for (const [task, note] of await read(live)) {
    for (const key of WRITTEN) Object.assign(task, { [key]: note[key] })
  }
  return unreadable
}
