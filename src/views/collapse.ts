import { type PMSettings, type Project, flattenTasks } from '@dotpm/core'
import { VALUE_GROUP } from '@dotpm/ui'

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
 * Folds or opens everything. A project with sub-projects in view stays open, or one row
 * would be all that is left. Without `grouped`, the projects keep the state they had.
 */
export function setAllCollapsed(settings: PMSettings, projects: Project[], collapsed: boolean, grouped: boolean): void {
  for (const project of projects) {
    const ids = collapsed
      ? flattenTasks(project.tasks)
          .filter((flat) => flat.task.subtasks.length > 0)
          .map((flat) => flat.task.id)
      : []
    const folded = grouped
      ? collapsed && !projects.some((other) => other.parentPath === project.filePath)
      : settings.collapsedTasks[project.filePath]?.includes(project.id)
    if (folded) ids.push(project.id)
    settings.collapsedTasks[project.filePath] = ids
  }
}
