import { parsePlainDate } from '../dates'
import {
  MILESTONE_MODES,
  type MilestoneMode,
  type MilestoneModes,
  type SortRule,
  type Task,
  VIEW_MODES,
  type ViewMode
} from '../types'

/** What a view can do with milestones. Only the table, which reads from top to bottom, can rule itself off by them. */
export const milestoneChoices = (view: ViewMode): readonly MilestoneMode[] =>
  view === 'table' ? MILESTONE_MODES : MILESTONE_MODES.filter((mode) => mode !== 'lines')

/** How a view shows milestones: as picked there, else as the settings have it, else as any task. */
export function milestoneMode(
  view: ViewMode,
  picked: MilestoneModes = {},
  defaults: MilestoneModes = {}
): MilestoneMode {
  const mode = picked[view] ?? defaults[view] ?? 'rows'
  return milestoneChoices(view).includes(mode) ? mode : 'rows'
}

export function hydrateMilestones(raw: unknown): MilestoneModes {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const modes: MilestoneModes = {}
  for (const view of VIEW_MODES) {
    const mode = milestoneChoices(view).find((choice) => choice === r[view])
    if (mode) modes[view] = mode
  }
  return modes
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
