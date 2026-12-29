import { Menu, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type Task, type Project, findTaskById, t } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { confirmDeleteTasks } from './confirmDelete'
import { openTaskModal, confirmDuplicateSubtasks, openProjectPicker } from './ModalFactory'
import { openDistributionSync } from '#modals/DistributionModal'
import { PluginMenu } from './PluginMenu'

export interface TaskMenuContext {
  plugin: PMPlugin
  project: Project
  onRefresh: () => Promise<void>
  /** Renames the task where it is listed. */
  onRename?: () => void
}

export function buildTaskContextMenu(menu: Menu, task: Task, ctx: TaskMenuContext): Menu {
  menu.addItem((item) =>
    item
      .setTitle(t('taskMenu.edit'))
      .setIcon('pencil')
      .onClick(() => {
        openTaskModal(ctx.plugin, ctx.project, {
          task,
          onSave: async () => {
            await ctx.onRefresh()
          }
        })
      })
  )
  const { onRename } = ctx
  if (onRename) {
    menu.addItem((item) => item.setTitle(t('taskMenu.rename')).setIcon('text-cursor-input').onClick(onRename))
  }
  menu.addItem((item) =>
    item
      .setTitle(t('taskMenu.addSubtask'))
      .setIcon('plus')
      .onClick(() => {
        openTaskModal(ctx.plugin, ctx.project, {
          parentId: task.id,
          onSave: async () => {
            await ctx.onRefresh()
          }
        })
      })
  )
  menu.addItem((item) =>
    item
      .setTitle(t('taskMenu.duplicate'))
      .setIcon('copy')
      .onClick(
        safeAsync(async () => {
          let includeSubtasks = false
          if (task.subtasks.length > 0) {
            const choice = await confirmDuplicateSubtasks(ctx.plugin.app, task.title)
            if (choice === null) return
            includeSubtasks = choice === 'with-subtasks'
          }
          await ctx.plugin.store.duplicateTask(ctx.project, task.id, includeSubtasks)
          await ctx.onRefresh()
        })
      )
  )
  menu.addItem((item) =>
    item
      .setTitle(t('taskMenu.moveToProject'))
      .setIcon('folder-input')
      .onClick(() => {
        const targets = ctx.plugin.index.projectRefs().filter((ref) => ref.path !== ctx.project.filePath)
        if (!targets.length) {
          new Notice(t('taskMenu.noOtherProject'))
          return
        }
        openProjectPicker(
          ctx.plugin,
          targets,
          safeAsync(async (ref) => {
            const target = await ctx.plugin.store.loadProjectByPath(ref.path)
            if (!target) return
            await ctx.plugin.store.moveTaskToProject(ctx.project, target, task.id)
            new Notice(t('taskMenu.moved', { title: task.title, project: target.title }))
            await ctx.onRefresh()
          })
        )
      })
  )
  if (ctx.plugin.index.copiesOf(task.id).length) {
    menu.addItem((item) =>
      item
        .setTitle(t('distribution.sync'))
        .setIcon('split')
        .onClick(safeAsync(() => openDistributionSync(ctx.plugin, task)))
    )
  }
  menu.addSeparator()
  if (task.archived) {
    menu.addItem((item) =>
      item
        .setTitle(t('common.unarchive'))
        .setIcon('archive-restore')
        .onClick(
          safeAsync(async () => {
            await ctx.plugin.store.unarchiveTask(ctx.project, task.id)
            new Notice(t('task.unarchived'))
            await ctx.onRefresh()
          })
        )
    )
  } else {
    menu.addItem((item) =>
      item
        .setTitle(t('common.archive'))
        .setIcon('archive')
        .onClick(
          safeAsync(async () => {
            await ctx.plugin.store.archiveTask(ctx.project, task.id)
            new Notice(t('task.archived'))
            await ctx.onRefresh()
          })
        )
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('taskMenu.delete'))
      .setIcon('trash-2')
      .setWarning(true)
      .onClick(
        safeAsync(async () => {
          const agreed = await confirmDeleteTasks(ctx.plugin, [{ project: ctx.project, taskIds: [task.id] }])
          if (agreed) {
            await ctx.plugin.store.deleteTask(ctx.project, task.id, agreed[0])
            await ctx.onRefresh()
          }
        })
      )
  )
  return menu
}

/** What keeps the menu of its own on a right click: the fields to paste into and the links to copy. */
const OWN_MENU = 'input, textarea, select, a, [contenteditable="true"]'

const hasOwnMenu = (event: MouseEvent): boolean => (event.target as Element | null)?.closest?.(OWN_MENU) != null

/** Opens a task's menu on a right click anywhere on `el`. */
export function attachTaskMenu(el: HTMLElement | SVGElement, task: Task, ctx: TaskMenuContext): void {
  const open = (event: MouseEvent): void => {
    if (hasOwnMenu(event)) return
    event.preventDefault()
    event.stopPropagation()
    buildTaskContextMenu(new PluginMenu(), task, ctx).showAtMouseEvent(event)
  }
  el.addEventListener('contextmenu', open as EventListener)
}

/** The same for a task known only by its place in the index, whose project is read once asked for. */
export function attachTaskRefMenu(
  el: HTMLElement,
  plugin: PMPlugin,
  { taskId, projectPath }: { taskId: string; projectPath: string }
): void {
  const open = safeAsync(async (event: MouseEvent) => {
    const project = await plugin.store.loadProjectByPath(projectPath)
    const task = project && findTaskById(project, taskId)
    if (!project || !task) return
    // The page follows the index, so it redraws by itself.
    const ctx = { plugin, project, onRefresh: () => Promise.resolve() }
    buildTaskContextMenu(new PluginMenu(), task, ctx).showAtMouseEvent(event)
  })
  el.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    open(event)
  })
}
