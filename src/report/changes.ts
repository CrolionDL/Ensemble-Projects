import {
  type SnapshotProject,
  type WeekSnapshot,
  deviationText,
  formatDateLong,
  percentText,
  planStateLabel,
  t
} from '@dotpm/core'
import { type ProjectRef, type TaskRef, type VaultIndex, reportSnapshots } from '#store'
import { type PeriodProject, type PeriodTask, type ReportPeriod, tasksIn } from './reportData'

/** Work that ran past its date since the last report, or was given another one. */
export interface PeriodChange {
  kind: 'late' | 'moved'
  task: TaskRef
  project: PeriodProject
  /** The date it had before. The same as `to` for work that is late. */
  from: string
  to: string
}

export interface PeriodChanges {
  /** The snapshot compared with, or null before there is one. */
  previous: WeekSnapshot | null
  /** False where the one or the other snapshot kept no dates, being from before they did. */
  datesKnown: boolean
  /** How many tasks and milestones were finished in the period. */
  done: number
  list: PeriodChange[]
  /** The same as `list`, with the tasks nothing can be said of by name any more. */
  counts: Record<PeriodChange['kind'], number>
}

/** The last snapshot from before the period that has the project in it. */
export function previousSnapshot(index: VaultIndex, ref: ProjectRef, from: string): WeekSnapshot | null {
  return (
    reportSnapshots(index, ref).find(({ date, projects }) => date < from && projects.some(({ id }) => id === ref.id)) ??
    null
  )
}

/** What happened in the period, told from the dates two snapshots kept. */
export function periodChanges(
  index: VaultIndex,
  ref: ProjectRef,
  snapshot: WeekSnapshot,
  period: ReportPeriod
): PeriodChanges {
  const previous = previousSnapshot(index, ref, period.from)
  const now = datesOf(snapshot)
  const before = previous && datesOf(previous)
  const since = previous?.date ?? period.from
  const list: PeriodChange[] = []
  const counts = { late: 0, moved: 0 }
  let finished = 0
  for (const entry of tasksIn(index, ref, snapshot)) {
    if (finishedIn(entry, period.from, snapshot.date)) finished++
    const { task, project } = entry
    const to = now?.get(entry.id)
    if (!to) continue
    const from = before?.get(entry.id) ?? to
    // Late already when last reported is no news.
    const kind = to < snapshot.date && from >= since ? 'late' : from !== to ? 'moved' : null
    if (!kind) continue
    counts[kind]++
    if (task) list.push({ kind, task, project, from, to })
  }
  list.sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.to.localeCompare(b.to) || a.task.title.localeCompare(b.task.title)
  )
  return { previous, datesKnown: now !== null && before !== null, done: finished, list, counts }
}

const datesOf = ({ dues }: WeekSnapshot): Map<string, string> | null =>
  dues ? new Map(dues.map(({ id, due }) => [id, due])) : null

const finishedIn = ({ done, completed }: PeriodTask, from: string, to: string): boolean =>
  done && completed !== '' && completed >= from && completed <= to

/** Percentage points gained since the last snapshot, to one decimal. Null when either has no figure. */
export function pointsSince(project: SnapshotProject, previous: WeekSnapshot | null): number | null {
  const before = previous?.projects.find(({ id }) => id === project.id)?.actual
  if (project.actual === null || before === null || before === undefined) return null
  return Math.round((project.actual - before) * 10) / 10
}

/** The state of things in a few sentences, made from the figures alone: nothing in it is hidden work's name. */
export function writeConclusion([overall, ...others]: SnapshotProject[], changes: PeriodChanges): string[] {
  const lines: string[] = []
  if (overall.actual !== null) {
    const points = pointsSince(overall, changes.previous)
    const values = {
      percent: percentText(overall.actual),
      date: formatDateLong(changes.previous?.date ?? ''),
      points: String(Math.abs(points ?? 0))
    }
    if (points === null) lines.push(t('report.auto.progress', values))
    else lines.push(t(points > 0 ? 'report.auto.up' : points < 0 ? 'report.auto.down' : 'report.auto.same', values))
  }
  if (overall.expected !== null && overall.deviation !== null) {
    lines.push(
      t('report.auto.plan', {
        expected: percentText(overall.expected),
        deviation: deviationText(overall.deviation, overall),
        state: planStateLabel(overall.state)
      })
    )
  }

  const join = (parts: string[]): string => parts.join(t('report.auto.separator'))
  const named = (state: SnapshotProject['state']): string[] =>
    others.filter((project) => project.state === state).map((project) => project.title)
  const [delayed, attention] = [named('delayed'), named('attention')]
  const judged = delayed.length + attention.length + named('on-track').length
  if (delayed.length || attention.length) {
    const parts: string[] = []
    const names = (titles: string[]) => ({
      count: String(titles.length),
      names: titles.join(t('report.auto.nameSeparator'))
    })
    if (delayed.length) parts.push(t('report.auto.delayed', names(delayed)))
    if (attention.length) parts.push(t('report.auto.attention', names(attention)))
    lines.push(t('report.auto.projects', { count: String(judged), parts: join(parts) }))
  } else if (judged > 1) lines.push(t('report.auto.projectsFine', { count: String(judged) }))

  const events = (
    [
      ['report.auto.done', changes.done],
      ['report.auto.late', changes.counts.late],
      ['report.auto.moved', changes.counts.moved]
    ] as const
  ).flatMap(([key, n]) => (n ? [t(key, { count: String(n) })] : []))
  if (events.length) lines.push(t('report.auto.period', { parts: join(events) }))
  return lines
}
