import { parsePlainDate } from '../dates'
import { t } from '../i18n'
import type { TaskType } from '../types'
import { appendYaml } from './YamlParser'

export const BASELINE_FRONTMATTER_KEY = 'pm-baseline'

/** One task as it was planned when the baseline was set. Empty dates were unset then. */
export interface BaselineTask {
  id: string
  title: string
  type: TaskType
  start: string
  due: string
  /** Whether it was a key milestone at the time. */
  key: boolean
}

/**
 * One version of a project's plan. A version is one note that is written once and never
 * again: setting the baseline anew adds the next version.
 */
export interface Baseline {
  id: string
  /** The project's id rather than its path or title, so a rename or move loses nothing. */
  projectId: string
  /** Counts up from 1 within a project. The highest one applies. */
  version: number
  /** YYYY-MM-DD, the day the plan was agreed. */
  date: string
  /** Empty only on a first version. */
  reason: string
  createdAt: string
  tasks: BaselineTask[]
}

function readDate(raw: unknown): string {
  return typeof raw === 'string' && parsePlainDate(raw) ? raw : ''
}

function hydrateBaselineTask(raw: unknown): BaselineTask | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id) return null
  return {
    id: r.id,
    title: typeof r.title === 'string' ? r.title : r.id,
    type: r.type === 'milestone' || r.type === 'subtask' ? r.type : 'task',
    start: readDate(r.start),
    due: readDate(r.due),
    key: r.key === true
  }
}

/** Null when the note names no project or version, which leaves nothing to attach it to. */
export function hydrateBaseline(frontmatter: Record<string, unknown>, fallbackId: string): Baseline | null {
  const { id, projectId, version, reason, createdAt, tasks } = frontmatter
  if (typeof projectId !== 'string' || !projectId) return null
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null
  return {
    id: typeof id === 'string' && id ? id : fallbackId,
    projectId,
    version,
    date: readDate(frontmatter.date),
    reason: typeof reason === 'string' ? reason : '',
    createdAt: typeof createdAt === 'string' ? createdAt : '',
    tasks: Array.isArray(tasks) ? tasks.map(hydrateBaselineTask).filter((task) => task !== null) : []
  }
}

const cell = (text: string): string => text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()

/**
 * The properties hold everything the plugin reads. The body repeats them as a table, so
 * the plan stays readable with the plugin turned off.
 */
export function serializeBaseline(baseline: Baseline, projectTitle: string): string {
  const { tasks, ...fields } = baseline
  const lines = ['---']
  appendYaml(lines, { [BASELINE_FRONTMATTER_KEY]: true, ...fields, tasks }, 0)
  lines.push('---', '')
  lines.push(`# ${t('plan.baselineTitle', { title: cell(projectTitle), version: baseline.version })}`, '')
  lines.push(`- ${t('plan.baselineDate')}: ${baseline.date}`)
  if (baseline.reason) lines.push(`- ${t('plan.reason')}: ${cell(baseline.reason)}`)
  lines.push('', t('plan.baselineNote'), '')
  const row = (cells: string[]): string => `| ${cells.join(' | ')} |`
  lines.push(row([t('plan.task'), t('plan.start'), t('plan.finish'), t('plan.keyMilestone')]))
  lines.push(row(['---', '---', '---', '---']))
  for (const task of tasks) {
    lines.push(row([cell(task.title), task.start, task.due, task.key ? t('plan.yes') : '']))
  }
  return lines.join('\n') + '\n'
}
