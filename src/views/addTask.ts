import type PMPlugin from '#main'
import type { ProjectScope } from '#store'
import type { Task } from '@dotpm/core'
import { openTaskModal } from '#ui/ModalFactory'

export interface AddTaskOptions {
  defaults?: Partial<Task>
  onSave: () => void | Promise<void>
}

/**
 * Opens the editor for a new task straight away. Which project it belongs to is a field in
 * there, starting out as the one the page is about. A page of several projects alike starts
 * on the one the last task went to when that is in view.
 */
export function openAddTask(plugin: PMPlugin, scope: ProjectScope, opts: AddTaskOptions): void {
  const { kind } = scope.spec
  const about = kind === 'project' || kind === 'subtree'
  const last = about ? undefined : scope.projects.find((project) => project.filePath === plugin.lastTaskProject)
  const project = last ?? scope.primary
  if (!project) return
  openTaskModal(plugin, project, { defaults: opts.defaults, onSave: () => opts.onSave() })
}
