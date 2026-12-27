import { type App, TFile } from 'obsidian'
import {
  type Project,
  type Task,
  TASK_FRONTMATTER_KEY,
  findTaskById,
  flattenTasks,
  parseFrontmatter
} from '@dotpm/core'
import { TASK_VALUES, sameValue, taskFromNote } from '#store/noteValues'

const SETTLE_MS = 350

const PARALLEL_READS = 32

/** Which task each note of a project is, for following the links between them. */
const pathsToIds = (project: Project): Map<string, string> =>
  new Map(flattenTasks(project.tasks).flatMap(({ task }) => (task.filePath ? [[task.filePath, task.id]] : [])))

/** The task as its note has it on disk, past every cache. Null when the note can't be read as one. */
export async function readTaskNote(
  app: App,
  project: Project,
  path: string,
  idByPath = pathsToIds(project)
): Promise<Task | null> {
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  const parsed = parseFrontmatter(await app.vault.read(file))
  if (parsed.kind !== 'frontmatter' || parsed.frontmatter[TASK_FRONTMATTER_KEY] !== true) return null
  return taskFromNote(app, parsed.frontmatter, '', path, idByPath).task
}

const differs = (a: Task, b: Task): boolean => TASK_VALUES.some((key) => !sameValue(key, a[key], b[key]))

/**
 * Brings the loaded project level with its task notes. The store follows edits made
 * elsewhere after a delay, and what is planned here has to start from what the notes say now.
 * Answers the ids of tasks whose note can't be read, which must not be written.
 */
export async function catchUpWithNotes(app: App, project: Project): Promise<Set<string>> {
  const unreadable = new Set<string>()
  const read = async (tasks: Task[]): Promise<[Task, Task][]> => {
    const idByPath = pathsToIds(project)
    const fresh: (Task | null)[] = []
    for (let i = 0; i < tasks.length; i += PARALLEL_READS) {
      const batch = tasks.slice(i, i + PARALLEL_READS)
      fresh.push(...(await Promise.all(batch.map((task) => readTaskNote(app, project, task.filePath ?? '', idByPath)))))
    }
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
    for (const key of TASK_VALUES) Object.assign(task, { [key]: note[key] })
  }
  return unreadable
}
