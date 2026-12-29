import type PMPlugin from '#main'
import { type Project, type Task, duePatch, findTaskById, flattenTasks, t } from '@dotpm/core'
import type { TaskSource } from '#store'
import type { UpdateDraft, UpdateValues } from './UpdateDraft'
import { type DraftChange, dropSatisfied, evaluateDraft, missingChanges, valueText } from './evaluate'
import { catchUpWithNotes, readTaskNote } from './notes'

type Host = Pick<PMPlugin, 'app' | 'index' | 'store'>

const SIDE_FIELDS = ['start', 'due', 'completed'] as const

/** A date the reader didn't touch that moves because of the ones they did. */
export interface SideEffect {
  path: string
  taskId: string
  projectTitle: string
  taskTitle: string
  field: (typeof SIDE_FIELDS)[number]
  from: string
  to: string
  fromText: string
  toText: string
  /** It moves a date the reader set in this very update. */
  overrides: boolean
}

export interface UpdatePlan {
  changes: DraftChange[]
  /** Stays on the page: it needs the reader first. */
  blocked: DraftChange[]
  side: SideEffect[]
  jobs: UpdateJob[]
  /** Every project the update reaches, scheduling included. */
  touched: string[]
}

interface UpdateJob {
  project: Project
  patches: Map<string, UpdateValues>
}

export interface UpdateResult {
  saved: DraftChange[]
  failed: { change: DraftChange; reason: string }[]
  side: SideEffect[]
  /** The dates that moved aren't the ones the reader was shown. */
  sideDiffers: boolean
}

/** Checks the whole draft against the notes as they are on disk, and works out what saving it would do. */
export async function planUpdate(host: Host, draft: UpdateDraft): Promise<UpdatePlan> {
  const refs = new Map(host.index.projectRefs().map((ref) => [ref.id, ref]))
  const byProject = new Map<string, ReturnType<UpdateDraft['entries']>>()
  for (const entry of draft.entries()) {
    byProject.set(entry.projectId, [...(byProject.get(entry.projectId) ?? []), entry])
  }
  const all: DraftChange[] = []
  const jobs: UpdateJob[] = []
  for (const [id, entries] of byProject) {
    const path = refs.get(id)?.path
    const project = path ? await host.store.loadProjectByPath(path) : null
    if (!project) {
      all.push(...missingChanges(entries))
      continue
    }
    const unreadable = await catchUpWithNotes(host.app, project)
    dropSatisfied(draft, project)
    const { changes } = evaluateDraft(project, host.store.configFor(project), entries, unreadable)
    all.push(...changes)
    const patches = new Map<string, UpdateValues>()
    for (const { entry, field, to, issue } of changes) {
      if (!issue) patches.set(entry.taskId, { ...patches.get(entry.taskId), [field]: to })
    }
    if (patches.size) jobs.push({ project, patches })
  }
  const { side, touched } = await rehearse(host, jobs)
  return { changes: all.filter((c) => !c.issue), blocked: all.filter((c) => c.issue), side, jobs, touched }
}

/** What the reader agreed to, for telling whether it is still what would be written. */
export function planSignature(plan: UpdatePlan): string {
  const change = (c: DraftChange): unknown[] => [c.entry.projectId, c.entry.taskId, c.field, c.from, c.to]
  return JSON.stringify([
    plan.changes.map(change),
    plan.blocked.map(change),
    plan.side.map((s) => [s.path, s.taskId, s.field, s.from, s.to])
  ])
}

/** The one order both the rehearsal and the save follow. Every value lands before any date is scheduled. */
async function write(
  store: TaskSource,
  jobs: UpdateJob[],
  settle?: () => Promise<void>
): Promise<Map<Project, string>> {
  const errors = new Map<Project, string>()
  const attempt = async (project: Project, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work()
    } catch (e) {
      console.error(`[PM] Failed to save updates to "${project.title}":`, e)
      errors.set(project, e instanceof Error ? e.message : String(e))
    }
  }
  for (const { project, patches } of jobs) {
    await attempt(project, () =>
      store.updateTasks(project, [...patches.keys()], (task) => {
        const patch = { ...patches.get(task.id) }
        return patch.due === undefined ? patch : { ...patch, ...duePatch(task, patch.due) }
      })
    )
  }
  await settle?.()
  for (const { project, patches } of jobs) {
    for (const [id, patch] of patches) {
      if (patch.due !== undefined) await attempt(project, () => store.scheduleAfterChange(project, id))
    }
  }
  return errors
}

/**
 * Runs the save on copies, through the store's own code with its writes taken out, so the
 * dates shown beforehand come from the same scheduling that will move them.
 */
async function rehearse(host: Host, jobs: UpdateJob[]): Promise<Pick<UpdatePlan, 'side' | 'touched'>> {
  if (!jobs.length) return { side: [], touched: [] }
  const copies = new Map(jobs.map(({ project }) => [project.filePath, structuredClone(project)]))
  const nothing = (): void => {}
  const index = Object.create(host.index, {
    task: {
      value: (id: string) => {
        const ref = host.index.task(id)
        const copy = ref?.projectPath ? copies.get(ref.projectPath) : undefined
        const task = copy ? findTaskById(copy, id) : null
        return ref && task
          ? { ...ref, status: task.status, start: task.start, due: task.due, completed: task.completed }
          : ref
      }
    }
  }) as Host['index']
  const store = Object.create(host.store, {
    index: { value: index },
    markDirty: { value: nothing },
    saveProject: { value: () => Promise.resolve() },
    emitFollowed: { value: nothing },
    followedDates: { value: new Map() },
    loadProjectByPath: {
      value: async (path: string) => {
        const known = copies.get(path)
        if (known) return known
        const live = await host.store.loadProjectByPath(path)
        if (!live) return null
        await catchUpWithNotes(host.app, live)
        const copy = structuredClone(live)
        copies.set(path, copy)
        return copy
      }
    }
  }) as TaskSource
  const before = new Map(jobs.map(({ project }) => [project.filePath, dates(project)]))
  await write(
    store,
    jobs.map(({ project, patches }) => ({ project: copies.get(project.filePath) ?? project, patches }))
  )
  const side: SideEffect[] = []
  for (const [path, copy] of copies) {
    const live = before.get(path) ?? dates((await host.store.loadProjectByPath(path)) ?? copy)
    side.push(...sideEffects(copy, live, jobs.find((job) => job.project.filePath === path)?.patches))
  }
  return { side, touched: [...copies.keys()] }
}

type Dates = Map<string, Pick<Task, (typeof SIDE_FIELDS)[number]>>

function dates(project: Project): Dates {
  return new Map(
    flattenTasks(project.tasks).map(({ task: { id, start, due, completed } }) => [id, { start, due, completed }])
  )
}

function sideEffects(project: Project, before: Dates, patches?: Map<string, UpdateValues>): SideEffect[] {
  return flattenTasks(project.tasks).flatMap(({ task }) => {
    const old = before.get(task.id)
    if (!old) return []
    const asked = patches?.get(task.id)?.due
    const expected = { ...old, ...(asked === undefined ? {} : { due: asked }) }
    return SIDE_FIELDS.filter((field) => task[field] !== expected[field]).map((field) => ({
      path: project.filePath,
      taskId: task.id,
      projectTitle: project.title,
      taskTitle: task.title,
      field,
      from: expected[field],
      to: task[field],
      fromText: valueText(field, expected[field]),
      toText: valueText(field, task[field]),
      overrides: field === 'due' && asked !== undefined
    }))
  })
}

/** Scheduling reads tasks of other projects from the index, which hears of a save a moment later. */
async function indexed(host: Host, jobs: UpdateJob[]): Promise<void> {
  const behind = (): boolean =>
    jobs.some(({ project, patches }) =>
      [...patches].some(([id, patch]) => {
        const ref = host.index.task(id)
        return ref !== null && patch.due !== undefined && ref.due !== findTaskById(project, id)?.due
      })
    )
  for (let tries = 0; tries < 30 && behind(); tries++) {
    await new Promise((resolve) => window.setTimeout(resolve, 50))
  }
}

/**
 * Writes what the reader confirmed. Null when that is no longer what would be written, with
 * nothing touched. Success is read back from the notes, never assumed; what didn't make it
 * stays in the draft.
 */
export async function saveUpdate(host: Host, draft: UpdateDraft, confirmed: UpdatePlan): Promise<UpdateResult | null> {
  const plan = await planUpdate(host, draft)
  if (planSignature(plan) !== planSignature(confirmed)) return null
  const projects = (await host.store.loadProjects(plan.touched)).map((project) => ({ project, before: dates(project) }))
  const errors = await write(host.store, plan.jobs, () => indexed(host, plan.jobs))

  const saved: DraftChange[] = []
  const failed: UpdateResult['failed'] = []
  for (const { project, patches } of plan.jobs) {
    const notes = new Map<string, Task | null>()
    for (const id of patches.keys()) {
      const path = findTaskById(project, id)?.filePath
      notes.set(id, path ? await readTaskNote(host.app, project, path) : null)
    }
    for (const change of plan.changes.filter((c) => c.entry.projectId === project.id)) {
      const { taskId } = change.entry
      const moved = plan.side.find((s) => s.taskId === taskId && s.field === change.field)
      const wanted: Task[keyof UpdateValues][] = [change.to, ...(moved ? [moved.to] : [])]
      const got = notes.get(taskId)?.[change.field]
      if (got !== undefined && wanted.includes(got)) {
        saved.push(change)
        draft.drop(change.entry.projectId, taskId, change.field)
      } else failed.push({ change, reason: errors.get(project) ?? t('update.writeFailed') })
    }
  }
  // A failed write leaves its values in memory, where every view would show them as saved.
  if (errors.size) for (const { project } of projects) await catchUpWithNotes(host.app, project)
  const side = projects.flatMap(({ project, before }) => {
    const job = plan.jobs.find((entry) => entry.project === project)
    const written = new Map(
      [...(job?.patches ?? [])].filter(([id]) => saved.some((c) => c.entry.taskId === id && c.field === 'due'))
    )
    return sideEffects(project, before, written)
  })
  const sideDiffers = planSignature({ ...plan, side }) !== planSignature({ ...plan, side: sameOrder(plan.side, side) })
  return { saved, failed, side, sideDiffers }
}

/** `side` in the order `like` lists the same moves, so only a different move counts as different. */
function sameOrder(side: SideEffect[], like: SideEffect[]): SideEffect[] {
  const at = (s: SideEffect): number =>
    like.findIndex((l) => l.path === s.path && l.taskId === s.taskId && l.field === s.field)
  return [...side].sort((a, b) => at(a) - at(b))
}
