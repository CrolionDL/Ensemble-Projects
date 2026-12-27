import type { App, TFile } from 'obsidian'
import {
  type SnapshotProject,
  type SnapshotTask,
  type WeekSnapshot,
  makeId,
  sanitizeFileName,
  serializeSnapshot,
  today
} from '@dotpm/core'
import { keepProjectId } from './Baselines'
import type { ProjectRef, SnapshotRef, TaskRef, VaultIndex } from './VaultIndex'
import { ensureFolder, findIgnoringCase, projectSnapshotFolder } from './vaultFs'

/** The project a snapshot is taken of: the one at the top, so that a week is always whole. */
export function snapshotRoot(index: VaultIndex, ref: ProjectRef): ProjectRef {
  return index.ancestorRefs(ref.path)[0] ?? ref
}

export interface CountedTask {
  task: TaskRef
  done: boolean
}

/** Cancelled work, and work put away unfinished, is left out with everything under it. */
export function countedRefs(index: VaultIndex, ref: ProjectRef): CountedTask[] {
  const tasks = index.taskRefs(ref.path)
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const dropped = (task: TaskRef): boolean => {
    const category = index.categoryOf(ref, task)
    return category === 'cancelled' || (task.archived && category !== 'done')
  }
  return tasks.flatMap((task) => {
    const seen = new Set<string>()
    for (
      let at: TaskRef | undefined = task;
      at && !seen.has(at.id);
      at = at.parentId ? byId.get(at.parentId) : undefined
    ) {
      if (dropped(at)) return []
      seen.add(at.id)
    }
    return [{ task, done: index.categoryOf(ref, task) === 'done' }]
  })
}

export const taskFacts = (project: ProjectRef, task: TaskRef, done: boolean): SnapshotTask => ({
  id: task.id,
  projectId: project.id,
  done,
  completed: task.completed,
  start: task.start,
  due: task.due
})

/** How a project and everything under it stands today. Nothing is written yet. */
export function takeSnapshot(index: VaultIndex, root: ProjectRef, asOf: string = today().toString()): WeekSnapshot {
  const refs = [root, ...index.descendantRefs(root.path, index.isArchived(root.path))]
  const projects = refs.map((ref): SnapshotProject => {
    const plan = index.planOf(ref, asOf)
    const span = index.spanOf(ref, asOf)
    const rules = index.progressRulesOf(ref)
    const byDate = index.byDateCount(ref)
    return {
      id: ref.id,
      title: ref.title,
      parentId: ref === root ? '' : (index.parentOf(ref.path)?.id ?? ''),
      actual: plan.actual,
      ...(byDate ? { byDate } : {}),
      expected: plan.expected,
      // Work without dates is held to be where it should be, which is no comparison.
      deviation: plan.state === null ? null : plan.deviation,
      state: plan.state,
      lagState: plan.lagState,
      baseline: plan.baseline?.version ?? null,
      finish: span?.finish ?? '',
      forecast: span?.forecast ?? '',
      rollup: rules.progressRollup,
      defaultTaskWeight: rules.defaultTaskWeight,
      progressCeiling: rules.progressCeiling,
      ...index.thresholdsOf(ref)
    }
  })
  return {
    id: makeId(),
    projectId: root.id,
    date: asOf,
    createdAt: new Date().toISOString(),
    note: '',
    projects,
    milestones: index.keyMilestonesOf(root, asOf).map(({ task, planned, forecast, done }) => ({
      id: task.id,
      title: task.title,
      projectId: (task.projectPath && index.projectRef(task.projectPath)?.id) || task.projectId,
      planned,
      forecast,
      done
    })),
    dues: refs.flatMap((ref) => index.openTasks(ref).flatMap(({ id, due }) => (due ? [{ id, due }] : []))),
    tasks: refs.flatMap((ref) => countedRefs(index, ref).map(({ task, done }) => taskFacts(ref, task, done)))
  }
}

/**
 * Writes snapshots as confirmed, a new note each, whatever is there already. If one can't be
 * written, those before it are taken back.
 */
export async function saveSnapshots(
  { app, index }: { app: App; index: VaultIndex },
  snapshots: WeekSnapshot[],
  note = ''
): Promise<SnapshotRef[]> {
  const written: { file: TFile; snapshot: WeekSnapshot }[] = []
  try {
    for (const taken of snapshots) {
      const ref = index.projectRefs(true).find((project) => project.id === taken.projectId)
      if (!ref) continue
      const covered = new Set(taken.projects.map((project) => project.id))
      for (const project of [ref, ...index.descendantRefs(ref.path, true)]) {
        if (covered.has(project.id)) await keepProjectId(app, project)
      }
      const snapshot = { ...taken, note: note.trim() }
      const folder = projectSnapshotFolder(app, ref.path)
      await ensureFolder(app, folder)
      const base = `${folder}/${sanitizeFileName(ref.title).slice(0, 60).trim()} ${snapshot.date}`
      let path = `${base}.md`
      for (let n = 2; findIgnoringCase(app, path); n++) path = `${base} ${n}.md`
      written.push({ file: await app.vault.create(path, serializeSnapshot(snapshot, ref.title)), snapshot })
    }
  } catch (e) {
    for (const { file } of written) await app.fileManager.trashFile(file)
    throw e
  }
  return written.map(({ file, snapshot }) => ({ ...snapshot, path: file.path }))
}

/** The saved snapshots a report can be made from, latest first, one to a day. */
export function reportSnapshots(index: VaultIndex, ref: ProjectRef): WeekSnapshot[] {
  const root = snapshotRoot(index, ref)
  const byDay = new Map<string, WeekSnapshot>()
  for (const snapshot of index.snapshotsOf(ref)) {
    // One taken of the whole tree says more than one of a part of it.
    const known = byDay.get(snapshot.date)
    if (!known || known.projectId !== root.id || snapshot.projectId === root.id) byDay.set(snapshot.date, snapshot)
  }
  return [...byDay.values()].reverse()
}
