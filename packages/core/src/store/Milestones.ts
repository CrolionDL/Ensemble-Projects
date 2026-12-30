import { parsePlainDate } from '../dates'
import {
  MILESTONE_MODES,
  type MilestoneMode,
  type MilestoneModes,
  type SortRule,
  type Task,
  type TaskQuery,
  VIEW_MODES,
  type ViewMode
} from '../types'

/** The views that run along dates: a milestone can divide them, and one of the project above can stand in them. */
export const isDatedView = (view: ViewMode): boolean => view === 'table' || view === 'gantt' || view === 'calendar'

export const milestoneChoices = (view: ViewMode): readonly MilestoneMode[] =>
  isDatedView(view) ? MILESTONE_MODES : MILESTONE_MODES.filter((mode) => mode !== 'lines')

/** How a view shows milestones: as picked there, else as the settings have it, else as any task. */
export function milestoneMode(
  view: ViewMode,
  picked: MilestoneModes = {},
  defaults: MilestoneModes = {}
): MilestoneMode {
  const mode = picked[view] ?? defaults[view] ?? 'rows'
  return milestoneChoices(view).includes(mode) ? mode : 'rows'
}

/**
 * How a view shows the milestones of the project above. Until that is picked they stay out,
 * unless that project was added to the view: then they are shown as the rest of it is.
 */
export function parentMilestoneMode(
  view: ViewMode,
  picked: MilestoneModes = {},
  defaults: MilestoneModes = {},
  inView = false
): MilestoneMode {
  const own = milestoneMode(view, picked, defaults)
  if (!isDatedView(view)) return own
  return picked.parents?.[view] ?? defaults.parents?.[view] ?? (inView ? own : 'hidden')
}

/** Whether a view that hides milestones, all or some of them, leaves this task out. */
export function leavesOut(hide: TaskQuery['hideMilestones'], task: Task): boolean {
  if (!hide || task.type !== 'milestone') return false
  return hide === true || hide(task)
}

export function hydrateMilestones(raw: unknown): MilestoneModes {
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const read = (from: Record<string, unknown>, views: readonly ViewMode[]): MilestoneModes => {
    const modes: MilestoneModes = {}
    for (const view of views) {
      const mode = milestoneChoices(view).find((choice) => choice === from[view])
      if (mode) modes[view] = mode
    }
    return modes
  }
  const r = record(raw)
  const parents = read(record(r.parents), VIEW_MODES.filter(isDatedView))
  return { ...read(r, VIEW_MODES), ...(Object.keys(parents).length && { parents }) }
}

/** The tasks with those milestones taken out that `lift` picks, whose subtasks move up into their place. */
export function liftMilestones(tasks: Task[], lift: (milestone: Task) => boolean): Task[] {
  let changed = false
  const lifted = tasks.flatMap((task) => {
    const subtasks = liftMilestones(task.subtasks, lift)
    if (task.type === 'milestone' && lift(task)) {
      changed = true
      return subtasks
    }
    if (subtasks === task.subtasks) return [task]
    changed = true
    return [{ ...task, subtasks }]
  })
  return changed ? lifted : tasks
}

/**
 * Whether a table set to show milestones as lines can. The lines stand for dates, so it has
 * to run by due date, and its headings may only be projects, which have milestones of their
 * own. A search looks for the milestones too, so they are rows while it lasts.
 */
export function milestoneLinesFit(sort: SortRule[], groupField: string, text = ''): boolean {
  return sort[0]?.key === 'due' && (groupField === 'none' || groupField === 'project') && !text.trim()
}

/** Whether a milestone can be a line: one without a date has no place among the tasks. */
export function isMilestoneLine(task: Task, showArchived: boolean): boolean {
  return task.type === 'milestone' && parsePlainDate(task.due) !== null && (showArchived || !task.archived)
}
