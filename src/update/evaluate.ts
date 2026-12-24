import {
  type Project,
  type ResolvedProjectConfig,
  type Task,
  findTaskById,
  formatDate,
  progressChoices,
  t
} from '@dotpm/core'
import { progressFixedReason } from '#ui/ProgressRuleFields'
import { UPDATE_FIELDS, type DraftEntry, type UpdateDraft, type UpdateField, type UpdateValues } from './UpdateDraft'

/** One value the reader changed, checked against what the notes and the rules say now. */
export interface DraftChange {
  entry: DraftEntry
  field: UpdateField
  projectTitle: string
  taskTitle: string
  from: Task[UpdateField]
  to: Task[UpdateField]
  fromText: string
  toText: string
  /** Why it can't be written as it stands. */
  issue?: { kind: 'conflict' | 'missing' | 'unreadable' | 'invalid'; text: string }
}

export interface Evaluation {
  changes: DraftChange[]
  /** The tasks as they would be once every change without an issue is written. */
  applied: Map<string, Task>
  tasks: Task[]
}

export function fieldLabel(field: UpdateField | 'start' | 'completed'): string {
  return {
    progress: t('columns.progress'),
    status: t('columns.status'),
    due: t('update.due'),
    start: t('update.start'),
    completed: t('update.completed')
  }[field]
}

export function valueText(field: UpdateField | 'start' | 'completed', value: unknown, config?: ResolvedProjectConfig) {
  if (field === 'progress') return `${String(value)}%`
  if (field === 'status') return config?.statuses.find((status) => status.id === value)?.label ?? String(value)
  return formatDate(String(value)) || t('update.noDate')
}

function applyValues(tasks: Task[], values: Map<string, UpdateValues>, applied: Map<string, Task>): Task[] {
  return tasks.map((task) => {
    const copy = { ...task, ...values.get(task.id), subtasks: applyValues(task.subtasks, values, applied) }
    applied.set(task.id, copy)
    return copy
  })
}

/** Changes whose project or task is gone, or whose project is archived. */
export function missingChanges(entries: DraftEntry[]): DraftChange[] {
  return entries.flatMap((entry) =>
    UPDATE_FIELDS.filter((field) => entry.next[field] !== undefined).map((field) =>
      describe(entry, field, undefined, entry, { kind: 'missing', text: t('update.missing') })
    )
  )
}

function describe(
  entry: DraftEntry,
  field: UpdateField,
  config: ResolvedProjectConfig | undefined,
  names: { projectTitle: string; taskTitle: string },
  issue?: DraftChange['issue']
): DraftChange {
  const from = entry.base[field] ?? ''
  const to = entry.next[field] ?? ''
  return {
    entry,
    field,
    projectTitle: names.projectTitle,
    taskTitle: names.taskTitle,
    from,
    to,
    fromText: valueText(field, from, config),
    toText: valueText(field, to, config),
    issue
  }
}

export function evaluateDraft(
  project: Project,
  config: ResolvedProjectConfig,
  entries: DraftEntry[],
  unreadable: ReadonlySet<string> = new Set()
): Evaluation {
  const changes: DraftChange[] = []
  const values = new Map<string, UpdateValues>()
  const present = entries.filter((entry) => {
    const task = findTaskById(project, entry.taskId)
    if (task && !task.archived) return true
    changes.push(...missingChanges([entry]))
    return false
  })

  const check = (field: UpdateField, invalid: (entry: DraftEntry, task: Task) => string | undefined): void => {
    for (const entry of present) {
      const task = findTaskById(project, entry.taskId)
      const next = entry.next[field]
      // Nothing left to write when the note has come to say the same.
      if (!task || next === undefined || task[field] === next) continue
      const names = { projectTitle: project.title, taskTitle: task.title }
      let issue: DraftChange['issue']
      if (unreadable.has(task.id)) issue = { kind: 'unreadable', text: t('update.unreadable') }
      else if (task[field] !== entry.base[field]) {
        issue = { kind: 'conflict', text: t('update.conflict', { value: valueText(field, task[field], config) }) }
      } else {
        const text = invalid(entry, task)
        if (text) issue = { kind: 'invalid', text }
      }
      changes.push(describe(entry, field, config, names, issue))
      if (!issue) values.set(task.id, { ...values.get(task.id), [field]: next })
    }
  }

  check('status', (entry) =>
    config.statuses.some((status) => status.id === entry.next.status) ? undefined : t('update.statusGone')
  )
  check('due', () => undefined)
  // Last, since a new status decides whether a progress value can be typed in at all.
  const interim = new Map<string, Task>()
  applyValues(project.tasks, values, interim)
  check('progress', (entry, task) => {
    const after = interim.get(task.id) ?? task
    const fixed = progressFixedReason(after, config)
    if (fixed) return fixed
    return progressChoices(after, config).includes(entry.next.progress ?? 0) ? undefined : t('update.notAChoice')
  })

  const applied = new Map<string, Task>()
  const tasks = applyValues(project.tasks, values, applied)
  const order = new Map([...applied.keys()].map((id, i) => [id, i]))
  const rank = (change: DraftChange): number => (order.get(change.entry.taskId) ?? order.size) * 3
  changes.sort((a, b) => rank(a) + UPDATE_FIELDS.indexOf(a.field) - (rank(b) + UPDATE_FIELDS.indexOf(b.field)))
  return { changes, applied, tasks }
}

/** Forgets changes the note already says, whoever wrote them there. */
export function dropSatisfied(draft: UpdateDraft, project: Project): void {
  for (const entry of draft.entries()) {
    if (entry.projectId !== project.id) continue
    const task = findTaskById(project, entry.taskId)
    if (!task) continue
    for (const field of UPDATE_FIELDS) {
      if (entry.next[field] === task[field]) draft.drop(entry.projectId, entry.taskId, field)
    }
  }
}
