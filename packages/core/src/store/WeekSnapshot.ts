import { Temporal, formatDateLong, parsePlainDate } from '../dates'
import { t, tn } from '../i18n'
import { type ProgressRollup, type StateThresholds, DEFAULT_SETTINGS, PROGRESS_ROLLUPS } from '../types'
import { type PlanStatus, readThresholds, resolveThresholds } from './Plan'
import { deviationText, percentText, planStateLabel } from './PlanText'
import { appendYaml } from './YamlParser'

export const SNAPSHOT_FRONTMATTER_KEY = 'pm-snapshot'

/** One project as it stood, with the rules it was judged by, so that no later change to them alters it. */
export interface SnapshotProject extends StateThresholds {
  id: string
  title: string
  /** The project above it in the snapshot, empty for the one it was taken of. */
  parentId: string
  /** Percentages, 0-100 unrounded. Null when nothing counted, or without a baseline. */
  actual: number | null
  /** How many tasks behind `actual` were reckoned from their dates. Absent when none were. */
  byDate?: number
  expected: number | null
  deviation: number | null
  state: PlanStatus
  /** What the deviation alone made of it, before a late key milestone. */
  lagState: PlanStatus
  /** The version of the baseline in force, null without one. */
  baseline: number | null
  /** YYYY-MM-DD, empty without dates: the planned finish and the one expected. */
  finish: string
  forecast: string
  rollup: ProgressRollup
  defaultTaskWeight: number
  progressCeiling: number
}

export interface SnapshotMilestone {
  id: string
  title: string
  projectId: string
  planned: string
  forecast: string
  done: boolean
}

export interface SnapshotDue {
  id: string
  due: string
}

/** A task as it stood. Without its name: a report names a task only by its note, and only if that still allows it. */
export interface SnapshotTask {
  id: string
  projectId: string
  done: boolean
  /** YYYY-MM-DD, each empty when unset. */
  completed: string
  start: string
  due: string
}

/** How a project and everything under it stood on a day. One note, written once and never again. */
export interface WeekSnapshot {
  id: string
  /** The project it was taken of. */
  projectId: string
  /** YYYY-MM-DD. */
  date: string
  createdAt: string
  note: string
  projects: SnapshotProject[]
  /** The key milestones. */
  milestones: SnapshotMilestone[]
  /** The due dates of open work, to tell later what slipped or moved. Absent from the earliest snapshots. */
  dues?: SnapshotDue[]
  /** Every task that counted, so a later report tells that day and not today. Absent from earlier snapshots. */
  tasks?: SnapshotTask[]
}

/** The Monday a day's week starts on. Empty for something that is no date. */
export function weekOf(date: string): string {
  const day = parsePlainDate(date)
  return day ? day.subtract({ days: day.dayOfWeek - 1 }).toString() : ''
}

/** The Mondays of the last `count` weeks, the one holding `date` last. */
export function weeksUpTo(date: string, count: number): string[] {
  const last = weekOf(date)
  if (!last) return []
  const monday = Temporal.PlainDate.from(last)
  return Array.from({ length: count }, (_, i) => monday.subtract({ weeks: count - 1 - i }).toString())
}

const text = (raw: unknown): string => (typeof raw === 'string' ? raw : '')
const number = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null)
const date = (raw: unknown): string => (typeof raw === 'string' && parsePlainDate(raw) ? raw : '')

const STATES: readonly PlanStatus[] = ['on-track', 'attention', 'delayed', 'no-baseline']
const readState = (raw: unknown): PlanStatus => STATES.find((state) => state === raw) ?? null

function records(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  const entries = raw as (Record<string, unknown> | null)[]
  return entries.filter((entry) => entry !== null && typeof entry === 'object' && text(entry.id) !== '') as Record<
    string,
    unknown
  >[]
}

function readProject(raw: Record<string, unknown>): SnapshotProject {
  return {
    id: text(raw.id),
    title: text(raw.title) || text(raw.id),
    parentId: text(raw.parentId),
    actual: number(raw.actual),
    ...(number(raw.byDate) ? { byDate: number(raw.byDate) ?? 0 } : {}),
    expected: number(raw.expected),
    deviation: number(raw.deviation),
    state: readState(raw.state),
    lagState: readState(raw.lagState),
    baseline: number(raw.baseline),
    finish: date(raw.finish),
    forecast: date(raw.forecast),
    rollup: PROGRESS_ROLLUPS.find((rollup) => rollup === raw.rollup) ?? DEFAULT_SETTINGS.progressRollup,
    defaultTaskWeight: number(raw.defaultTaskWeight) ?? DEFAULT_SETTINGS.defaultTaskWeight,
    progressCeiling: number(raw.progressCeiling) ?? DEFAULT_SETTINGS.progressCeiling,
    ...resolveThresholds(DEFAULT_SETTINGS, [readThresholds(raw)])
  }
}

/** Null when the note names no project or no day, which leaves nowhere to show it. */
export function hydrateSnapshot(frontmatter: Record<string, unknown>, fallbackId: string): WeekSnapshot | null {
  const projectId = text(frontmatter.projectId)
  const day = date(frontmatter.date)
  if (!projectId || !day) return null
  return {
    id: text(frontmatter.id) || fallbackId,
    projectId,
    date: day,
    createdAt: text(frontmatter.createdAt),
    note: text(frontmatter.note),
    projects: records(frontmatter.projects).map(readProject),
    milestones: records(frontmatter.milestones).map((raw) => ({
      id: text(raw.id),
      title: text(raw.title) || text(raw.id),
      projectId: text(raw.projectId),
      planned: date(raw.planned),
      forecast: date(raw.forecast),
      done: raw.done === true
    })),
    ...(Array.isArray(frontmatter.dues) && {
      dues: records(frontmatter.dues).flatMap((raw) =>
        date(raw.due) ? [{ id: text(raw.id), due: date(raw.due) }] : []
      )
    }),
    ...(Array.isArray(frontmatter.tasks) && {
      tasks: records(frontmatter.tasks).map((raw) => ({
        id: text(raw.id),
        projectId: text(raw.projectId),
        done: raw.done === true,
        completed: date(raw.completed),
        start: date(raw.start),
        due: date(raw.due)
      }))
    })
  }
}

const cell = (value: string): string => value.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
const row = (cells: string[]): string => `| ${cells.join(' | ')} |`

/** In one line, how far behind is on track, at risk and delayed, and how many days late where those count. */
export function thresholdsText(limits: StateThresholds): string {
  const attention = String(limits.attentionDays)
  const delayed = String(limits.delayedDays)
  const parts = [t('threshold.lag', { attention: String(limits.attentionLag), delayed: String(limits.delayedLag) })]
  if (limits.attentionDays !== false && limits.delayedDays !== false) {
    parts.push(t('threshold.days', { attention, delayed }))
  } else if (limits.attentionDays !== false) parts.push(t('threshold.daysAttention', { attention }))
  else if (limits.delayedDays !== false) parts.push(t('threshold.daysDelayed', { delayed }))
  return parts.join(' · ')
}

/** What puts a project in each state, the best first. Days late only ever judge tasks. */
export function thresholdRules({ attentionLag, delayedLag }: StateThresholds): { state: PlanStatus; text: string }[] {
  const text = (key: 'normal' | 'attention' | 'delayed', limit: number): string =>
    t(`threshold.${key}`, { limit: String(limit) })
  return [
    { state: 'on-track', text: text('normal', Math.min(attentionLag, delayedLag)) },
    { state: 'attention', text: text('attention', attentionLag) },
    { state: 'delayed', text: text('delayed', delayedLag) }
  ]
}

/** Like a baseline, the body repeats the properties as tables, readable without the plugin. */
export function serializeSnapshot(snapshot: WeekSnapshot, projectTitle: string): string {
  const { projects, milestones, dues, tasks, ...fields } = snapshot
  const lines = ['---']
  const kept = { ...fields, projects, milestones, ...(dues && { dues }), ...(tasks && { tasks }) }
  appendYaml(lines, { [SNAPSHOT_FRONTMATTER_KEY]: true, ...kept }, 0)
  lines.push('---', '')
  lines.push(`# ${t('snapshot.noteTitle', { title: cell(projectTitle), date: formatDateLong(snapshot.date) })}`, '')
  if (snapshot.note) lines.push(cell(snapshot.note), '')
  lines.push(t('snapshot.noteHint'), '')
  lines.push(
    row([
      t('common.project'),
      t('plan.actual'),
      t('plan.expected'),
      t('plan.deviation'),
      t('plan.state'),
      t('plan.expectedFinish'),
      t('plan.thresholds')
    ])
  )
  lines.push(row(Array<string>(7).fill('---')))
  const percent = (value: number | null): string => (value === null ? '' : percentText(value))
  for (const project of projects) {
    lines.push(
      row([
        cell(project.title),
        percent(project.actual),
        percent(project.expected),
        project.deviation === null ? '' : deviationText(project.deviation, project),
        planStateLabel(project.state),
        project.forecast,
        thresholdsText(project)
      ])
    )
  }
  const byDate = projects.find((project) => !project.parentId)?.byDate
  if (byDate) lines.push('', tn('progress.byDateCount', byDate))
  if (milestones.length) {
    lines.push('', row([t('plan.keyMilestone'), t('plan.finish'), t('plan.expectedFinish')]))
    lines.push(row(['---', '---', '---']))
    for (const milestone of milestones) lines.push(row([cell(milestone.title), milestone.planned, milestone.forecast]))
  }
  return lines.join('\n') + '\n'
}
