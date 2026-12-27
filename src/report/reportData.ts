import {
  type PlanStatus,
  type SnapshotProject,
  type StateThresholds,
  type WeekSnapshot,
  STATE_THRESHOLDS,
  Temporal,
  parsePlainDate
} from '@dotpm/core'
import type { ProjectRef, TaskRef, VaultIndex } from '#store'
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
  project: ProjectRef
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

export interface CountedTask {
  task: TaskRef
  done: boolean
}

/** The projects of a snapshot that a report on `ref` takes in, as they are now. */
export function projectsIn(index: VaultIndex, ref: ProjectRef, snapshot: WeekSnapshot): ProjectRef[] {
  const inReport = new Set(subtreeOf(snapshot, ref.id)?.map(({ project }) => project.id))
  return [ref, ...index.descendantRefs(ref.path, true)].filter((project) => inReport.has(project.id))
}

/** Cancelled work, and work put away unfinished, is left out with everything under it. */
export function countedTasks(index: VaultIndex, ref: ProjectRef): CountedTask[] {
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
  const projects = projectsIn(index, ref, snapshot)
  const gates = new Set(snapshot.milestones.map((milestone) => milestone.id))
  const { date } = snapshot
  // In a set order, since the index lists a note last once it was written to.
  const order = ({ task }: ReportCandidate): string => `${task.completed || task.due || '9'} ${task.title}`
  const found = projects.flatMap((project) =>
    countedTasks(index, project).flatMap(({ task, done }): ReportCandidate[] => {
      if (gates.has(task.id)) return [{ kind: 'milestone', task, project }]
      if (done && task.completed && task.completed <= date) {
        return task.completed >= period.from ? [{ kind: 'done', task, project }] : []
      }
      // Finished without a day, so nothing says which period it belongs to.
      if (done && !task.completed) return []
      const starts = task.start && task.start <= period.next
      const ends = task.due && task.due <= period.next
      return starts || ends ? [{ kind: 'ahead', task, project }] : []
    })
  )
  return found.sort((a, b) => order(a).localeCompare(order(b)))
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean)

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
  isExternal: (task: TaskRef) => boolean = (task) => task.external === true
): Report | null {
  const tree = subtreeOf(snapshot, ref.id)
  if (!tree) return null
  const [{ project: top }] = tree
  const changes = periodChanges(index, ref, snapshot, period)
  const projects = tree.map(({ project, depth }) => ({
    ...project,
    depth,
    points: pointsSince(project, changes.previous),
    ownThresholds: !sameThresholds(project, top)
  }))
  const shown = reportCandidates(index, ref, snapshot, period).filter(({ task }) => isExternal(task))
  const listed = (kind: ReportKind, day: (task: TaskRef) => string): ReportTask[] =>
    shown
      .filter((entry) => entry.kind === kind)
      .map(({ task, project }) => ({ title: task.title, project: project.title, date: day(task) }))
      .sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.title.localeCompare(b.title))
  const open = new Map(shown.filter((entry) => entry.kind === 'milestone').map((entry) => [entry.task.id, entry]))
  return {
    ...period,
    title: top.title,
    date: snapshot.date,
    overall: projects[0],
    projects,
    milestones: snapshot.milestones
      .flatMap((milestone): ReportMilestone[] => {
        const entry = open.get(milestone.id)
        if (!entry) return []
        const { title, planned, forecast, done } = milestone
        return [
          { title, project: entry.project.title, date: planned, forecast, done, late: daysLate(planned, forecast) }
        ]
      })
      .sort((a, b) => a.date.localeCompare(b.date)),
    changes: changes.list
      .filter(({ task }) => isExternal(task))
      .map(({ kind, task, project, from, to }) => ({
        kind,
        title: task.title,
        project: project.title,
        from,
        date: to
      })),
    done: listed('done', (task) => task.completed),
    ahead: listed('ahead', (task) => task.due),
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
