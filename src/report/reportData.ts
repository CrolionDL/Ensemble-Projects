import {
  type PlanStatus,
  type SnapshotProject,
  type SnapshotTask,
  type StateThresholds,
  type WeekSnapshot,
  STATE_THRESHOLDS,
  Temporal,
  parsePlainDate,
  t
} from '@dotpm/core'
import { type ProjectRef, type TaskRef, type VaultIndex, countedRefs, taskFacts } from '#store'
import { type PeriodChange, periodChanges, pointsSince, writeConclusion } from './changes'

/** What is added by hand to a report, all of it optional. One paragraph or point to a line. */
export interface ReportTexts {
  conclusion: string
  risks: string
  needs: string
}

export interface ReportPeriod {
  /** YYYY-MM-DD. The first day of the period; it ends on the snapshot's day. */
  from: string
  /** The last day the plan ahead covers. */
  next: string
}

export interface ReportProject extends SnapshotProject {
  depth: number
  /** Percentage points since the last snapshot. Null without one to compare with. */
  points: number | null
  /** Judged by other thresholds than the project the report is about. */
  ownThresholds: boolean
}

export interface ReportTask {
  title: string
  project: string
  /** The day it was finished, or is due. */
  date: string
}

export interface ReportMilestone extends ReportTask {
  forecast: string
  done: boolean
  /** Days the finish lies past the planned date. */
  late: number
}

export interface ReportChange extends ReportTask {
  kind: PeriodChange['kind']
  from: string
}

export interface Report extends ReportPeriod {
  title: string
  date: string
  overall: ReportProject
  projects: ReportProject[]
  milestones: ReportMilestone[]
  changes: ReportChange[]
  done: ReportTask[]
  ahead: ReportTask[]
  conclusion: string[]
  risks: string[]
  needs: string[]
}

export type ReportKind = 'done' | 'ahead' | 'milestone'

/** A task that belongs in the period, whether or not it may be shown. */
export interface ReportCandidate {
  kind: ReportKind
  task: TaskRef
  project: PeriodProject
  completed: string
  due: string
}

export function defaultPeriod(date: string, earlier: WeekSnapshot[]): ReportPeriod {
  const day = Temporal.PlainDate.from(date)
  const before = earlier.filter((snapshot) => snapshot.date < date).at(-1)
  const from = before ? Temporal.PlainDate.from(before.date).add({ days: 1 }) : day.subtract({ days: 6 })
  return { from: from.toString(), next: day.add({ days: 7 }).toString() }
}

/** The part of a snapshot a project heads, or null when it isn't in it. */
function subtreeOf(snapshot: WeekSnapshot, projectId: string): { project: SnapshotProject; depth: number }[] | null {
  const top = snapshot.projects.find((project) => project.id === projectId)
  if (!top) return null
  const found = [{ project: top, depth: 0 }]
  const seen = new Set([top.id])
  const visit = (parentId: string, depth: number): void => {
    for (const project of snapshot.projects) {
      if (project.parentId !== parentId || seen.has(project.id)) continue
      seen.add(project.id)
      found.push({ project, depth })
      visit(project.id, depth + 1)
    }
  }
  visit(top.id, 1)
  return found
}

const sameThresholds = (a: StateThresholds, b: StateThresholds): boolean =>
  STATE_THRESHOLDS.every((key) => a[key] === b[key])

/** A project of a snapshot, with what it is now. */
export interface PeriodProject {
  id: string
  /** Null where no project has its id any more, or several do: nothing then says what to call it. */
  ref: ProjectRef | null
}

/** The projects of a snapshot that a report on `ref` takes in, wherever each of them is now. */
export function projectsIn(index: VaultIndex, ref: ProjectRef, snapshot: WeekSnapshot): PeriodProject[] {
  const byId = new Map<string, ProjectRef | null>()
  for (const project of index.projectRefs(true)) byId.set(project.id, byId.has(project.id) ? null : project)
  return (subtreeOf(snapshot, ref.id) ?? []).map(({ project: { id } }) => ({
    id,
    ref: id === ref.id ? ref : (byId.get(id) ?? null)
  }))
}

/** What a project goes by today. A name kept from earlier may have been changed for being too telling. */
export const projectName = ({ ref }: PeriodProject): string => ref?.title ?? t('report.unnamedProject')

/** A task as the snapshot has it, or as it is now where the snapshot is too old to say. */
export interface PeriodTask extends SnapshotTask {
  /** Null once it was deleted, or shares its id: no one note then says whether it may be named. */
  task: TaskRef | null
  project: PeriodProject
}

function onlyTask(index: VaultIndex, id: string): TaskRef | null {
  const refs = index.tasksWithId(id)
  return refs.length === 1 ? refs[0] : null
}

export function tasksIn(index: VaultIndex, ref: ProjectRef, snapshot: WeekSnapshot): PeriodTask[] {
  const projects = projectsIn(index, ref, snapshot)
  if (!snapshot.tasks) {
    return projects.flatMap((project) =>
      project.ref
        ? countedRefs(index, project.ref).map(({ task, done }) => ({
            ...taskFacts(project.id, task, done),
            task: onlyTask(index, task.id),
            project
          }))
        : []
    )
  }
  const byId = new Map(projects.map((project) => [project.id, project]))
  return snapshot.tasks.flatMap((facts) => {
    const project = byId.get(facts.projectId)
    return project ? [{ ...facts, task: onlyTask(index, facts.id), project }] : []
  })
}

/**
 * Everything the period calls for: finished in it, planned for after it, and the key
 * milestones. Whether each may be shown to others is up to its own mark.
 */
export function reportCandidates(
  index: VaultIndex,
  ref: ProjectRef,
  snapshot: WeekSnapshot,
  period: ReportPeriod
): ReportCandidate[] {
  const gates = new Set(snapshot.milestones.map((milestone) => milestone.id))
  const { date } = snapshot
  // In a set order, since the index lists a note last once it was written to.
  const order = ({ task, completed, due }: ReportCandidate): string => `${completed || due || '9'} ${task.title}`
  const found = tasksIn(index, ref, snapshot).flatMap((entry): ReportCandidate[] => {
    const { task, project, done, completed, start, due } = entry
    if (!task) return []
    const candidate = (kind: ReportKind): ReportCandidate[] => [{ kind, task, project, completed, due }]
    if (gates.has(task.id)) return candidate('milestone')
    if (done && completed && completed <= date) return completed >= period.from ? candidate('done') : []
    // Finished without a day, so nothing says which period it belongs to.
    if (done && !completed) return []
    return (start && start <= period.next) || (due && due <= period.next) ? candidate('ahead') : []
  })
  return found.sort((a, b) => order(a).localeCompare(order(b)))
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean)

/** What tasks and projects are called in a report. */
export interface ReportNames {
  task: (task: TaskRef) => string
  project: (project: PeriodProject) => string
}

const CURRENT_NAMES: ReportNames = { task: ({ title }) => title, project: projectName }

/**
 * A report for people outside the team, from a snapshot: its figures and dates are the
 * snapshot's. A task or milestone comes in only when its note is marked as open to them.
 */
export function buildReport(
  index: VaultIndex,
  ref: ProjectRef,
  snapshot: WeekSnapshot,
  period: ReportPeriod,
  texts: ReportTexts,
  isExternal: (task: TaskRef) => boolean = (task) => task.external === true,
  names: ReportNames = CURRENT_NAMES
): Report | null {
  const tree = subtreeOf(snapshot, ref.id)
  if (!tree) return null
  const [{ project: top }] = tree
  const changes = periodChanges(index, ref, snapshot, period)
  const named = new Map(projectsIn(index, ref, snapshot).map((project) => [project.id, names.project(project)]))
  const projects = tree.map(({ project, depth }) => ({
    ...project,
    title: named.get(project.id) ?? t('report.unnamedProject'),
    depth,
    points: pointsSince(project, changes.previous),
    ownThresholds: !sameThresholds(project, top)
  }))
  const shown = reportCandidates(index, ref, snapshot, period).filter(({ task }) => isExternal(task))
  const listed = (kind: ReportKind, day: 'completed' | 'due'): ReportTask[] =>
    shown
      .filter((entry) => entry.kind === kind)
      .map(({ task, project, [day]: date }) => ({ title: names.task(task), project: names.project(project), date }))
      .sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.title.localeCompare(b.title))
  const open = new Map(shown.filter((entry) => entry.kind === 'milestone').map((entry) => [entry.task.id, entry]))
  return {
    ...period,
    title: projects[0].title,
    date: snapshot.date,
    overall: projects[0],
    projects,
    milestones: snapshot.milestones
      .flatMap((milestone): ReportMilestone[] => {
        const entry = open.get(milestone.id)
        if (!entry) return []
        const { planned, forecast, done } = milestone
        return [
          {
            title: names.task(entry.task),
            project: names.project(entry.project),
            date: planned,
            forecast,
            done,
            late: daysLate(planned, forecast)
          }
        ]
      })
      .sort((a, b) => a.date.localeCompare(b.date)),
    changes: changes.list
      .filter(({ task }) => isExternal(task))
      .map(({ kind, task, project, from, to }) => ({
        kind,
        title: names.task(task),
        project: names.project(project),
        from,
        date: to
      })),
    done: listed('done', 'completed'),
    ahead: listed('ahead', 'due'),
    conclusion: [...writeConclusion(projects, changes), ...lines(texts.conclusion)],
    risks: lines(texts.risks),
    needs: lines(texts.needs)
  }
}

function daysLate(planned: string, forecast: string): number {
  const [from, to] = [parsePlainDate(planned), parsePlainDate(forecast)]
  return from && to ? Math.max(from.until(to, { largestUnit: 'day' }).days, 0) : 0
}

export const STATE_COLORS: Record<'none' | NonNullable<PlanStatus>, string> = {
  'on-track': '#2f7d4f',
  attention: '#a65f00',
  delayed: '#b3261e',
  'no-baseline': '#5f6368',
  none: '#5f6368'
}
