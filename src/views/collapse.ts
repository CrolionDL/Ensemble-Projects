import type { PMSettings, Project } from '@dotpm/core'
import { VALUE_GROUP, type GanttRows } from '@dotpm/ui'

/**
 * Which parents are collapsed is the reader's own state, so it is read from settings at
 * render time and never carried on the task objects a reload replaces. Task ids are unique
 * across the vault, so a scope covering several projects reads one merged set. A folded
 * project is in its own list, by its own id.
 */
export function collapsedTaskIds(settings: PMSettings, projects: Project[]): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const project of projects) {
    for (const id of settings.collapsedTasks[project.filePath] ?? []) ids.add(id)
  }
  return ids
}

export function toggleCollapsed(settings: PMSettings, project: Project, taskId: string): void {
  const ids = settings.collapsedTasks[project.filePath] ?? []
  const at = ids.indexOf(taskId)
  if (at === -1) ids.push(taskId)
  else ids.splice(at, 1)
  settings.collapsedTasks[project.filePath] = ids
}

/**
 * Whether anything is folded. Projects fold only where they head their tasks, so `grouped`
 * says to count them, and `field` names the one whose values do instead.
 */
export function anyCollapsed(settings: PMSettings, projects: Project[], grouped: boolean, field?: string): boolean {
  return projects.some((project) =>
    (settings.collapsedTasks[project.filePath] ?? []).some((id) =>
      id.startsWith(VALUE_GROUP) ? !!field && id.startsWith(`${VALUE_GROUP}${field}:`) : grouped || id !== project.id
    )
  )
}

/**
 * What one press of the fold button folds: every open row of the innermost level on screen.
 * Pressed again, the level around it goes, until only the outermost headings are left.
 * `foldTasks` is off where tasks are listed whatever is folded above them.
 */
export function innermostOpen(rows: GanttRows, collapsedIds: ReadonlySet<string>, foldTasks = true): string[] {
  const open = rows.groups.filter(({ collapsed }) => !collapsed).map(({ group, depth }) => ({ id: group.id, depth }))
  if (foldTasks) {
    for (const { task, depth } of rows.tasks) {
      if (task.subtasks.length && !collapsedIds.has(task.id)) open.push({ id: task.id, depth })
    }
  }
  const deepest = Math.max(...open.map(({ depth }) => depth))
  return open.filter(({ depth }) => depth === deepest).map(({ id }) => id)
}

/** Folds rows. A task or a project is kept in its own project's list, the heading of a value in the one at `path`. */
export function foldRows(settings: PMSettings, projects: Project[], ids: string[], path: string): void {
  for (const id of ids) {
    const keeper = projects.find((project) => project.id === id || project.taskIndex.has(id))
    const key = keeper?.filePath ?? path
    settings.collapsedTasks[key] = [...new Set([...(settings.collapsedTasks[key] ?? []), id])]
  }
}

/** Opens everything. Without `grouped`, the projects keep the state they had. */
export function openAll(settings: PMSettings, projects: Project[], grouped: boolean): void {
  for (const project of projects) {
    const folded = !grouped && settings.collapsedTasks[project.filePath]?.includes(project.id)
    settings.collapsedTasks[project.filePath] = folded ? [project.id] : []
  }
}
