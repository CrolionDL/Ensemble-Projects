import { clickTarget } from '../PMViewRouter'
import {
  Chip,
  CollapseToggle,
  IconButton,
  type GanttGroupRow,
  labelDotClass,
  renderGroupLabel,
  renderStatusDot,
  safeAsync,
  ROW_HEIGHT,
  scaled
} from '@dotpm/ui'
import type PMPlugin from '#main'
import { type StatusConfig, type Task, t, tn } from '@dotpm/core'
import type { ProjectScope, TaskRef } from '#store'
import { openTaskByPath, openTaskModal } from '#ui/ModalFactory'
import { attachTaskMenu } from '#ui/TaskContextMenu'
import { toggleCollapsed } from '../collapse'
import { PluginMenu } from '#ui/PluginMenu'

export interface LabelContext {
  plugin: PMPlugin
  scope: ProjectScope
  statuses: StatusConfig[]
  collapsedIds: ReadonlySet<string>
  onRefresh: () => Promise<void>
}

/** A project's heading: the row folds it, its name opens it. */
export function renderProjectLabel(container: HTMLElement, row: GanttGroupRow, ctx: LabelContext): void {
  const project = ctx.scope.projects.find((entry) => entry.id === row.group.id)
  if (!project) return
  const el = renderGroupLabel(container, row, {
    onToggle: safeAsync(async () => {
      toggleCollapsed(ctx.plugin.settings, project, project.id)
      await ctx.plugin.saveSettings()
      await ctx.onRefresh()
    }),
    onOpen: safeAsync((e: MouseEvent) => ctx.plugin.router.openProjectLink(project.filePath, clickTarget(e)))
  })
  new IconButton(el)
    .setIcon('plus')
    .setTooltip(t('task.add'))
    .setRevealOnHover(true)
    .onClick((e) => {
      e.stopPropagation()
      openTaskModal(ctx.plugin, project, { onSave: () => ctx.onRefresh() })
    })
}

export function renderTaskLabel(container: HTMLElement, task: Task, depth: number, ctx: LabelContext): void {
  // One row is one task, so its project is resolved once here.
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  const el = container.createDiv('pm-gantt-label-row')
  el.style.height = `${ROW_HEIGHT}px`
  el.style.paddingLeft = `${scaled(depth * 18 + 8)}px`
  el.dataset.taskId = task.id
  attachTaskMenu(el, task, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })

  el.draggable = true
  el.addEventListener('dragstart', (e: DragEvent) => {
    e.dataTransfer?.setData('text/plain', task.id)
    el.addClass('pm-gantt-label-row--dragging')
  })
  el.addEventListener('dragend', () => {
    el.removeClass('pm-gantt-label-row--dragging')
  })
  let dropPosition: 'before' | 'after' = 'before'
  el.addEventListener('dragover', (e: DragEvent) => {
    e.preventDefault()
    const rect = el.getBoundingClientRect()
    const midY = rect.top + rect.height / 2
    dropPosition = e.clientY < midY ? 'before' : 'after'
    el.removeClass('pm-gantt-label-row--drop-before', 'pm-gantt-label-row--drop-after')
    el.addClass(dropPosition === 'before' ? 'pm-gantt-label-row--drop-before' : 'pm-gantt-label-row--drop-after')
  })
  el.addEventListener('dragleave', () => {
    el.removeClass('pm-gantt-label-row--drop-before', 'pm-gantt-label-row--drop-after')
  })
  el.addEventListener(
    'drop',
    safeAsync(async (e: DragEvent) => {
      e.preventDefault()
      el.removeClass('pm-gantt-label-row--drop-before', 'pm-gantt-label-row--drop-after')
      const draggedId = e.dataTransfer?.getData('text/plain')
      if (!draggedId || draggedId === task.id) return
      await ctx.plugin.store.reorderTask(project, draggedId, task.id, dropPosition)
      await ctx.onRefresh()
    })
  )

  if (task.subtasks.length > 0) {
    new CollapseToggle(el, {
      collapsed: ctx.collapsedIds.has(task.id),
      onToggle: safeAsync(async () => {
        toggleCollapsed(ctx.plugin.settings, project, task.id)
        await ctx.plugin.saveSettings()
        await ctx.onRefresh()
      })
    })
  } else {
    el.createSpan({ cls: 'pm-gantt-label-spacer' })
  }

  renderStatusDot(el, task.status, ctx.statuses, labelDotClass(task))

  const titleEl = el.createSpan({ text: task.title, cls: 'pm-gantt-label-title' })
  titleEl.addEventListener('click', () => {
    openTaskModal(ctx.plugin, project, { task, onSave: () => ctx.onRefresh() })
  })

  // A predecessor outside this view draws no arrow, so the row says it is there.
  const elsewhere = task.dependencies
    .filter((id) => !ctx.scope.taskById(id))
    .map((id) => ctx.plugin.index.task(id))
    .filter((ref): ref is TaskRef => ref !== null)
  if (elsewhere.length) {
    const nameOf = (ref: TaskRef) => {
      const owner = ref.projectPath ? ctx.plugin.index.projectRef(ref.projectPath) : null
      return owner ? t('gantt.inProject', { title: ref.title, project: owner.title }) : ref.title
    }
    new Chip(el)
      .setLabel(tn('gantt.dependsElsewhere', elsewhere.length))
      .setVariant('plain')
      .setSize('sm')
      .setTooltip(elsewhere.map(nameOf).join('\n'))
      .onClick((e) => {
        e.stopPropagation()
        const menu = new PluginMenu()
        for (const ref of elsewhere) {
          menu.addItem((item) =>
            item
              .setTitle(nameOf(ref))
              .setIcon('link-2')
              .onClick(
                safeAsync(() =>
                  openTaskByPath(ctx.plugin, ref.path, () => {
                    void ctx.onRefresh()
                  })
                )
              )
          )
        }
        menu.showAtMouseEvent(e)
      })
  }

  // Drawn even when empty, so what stands before it lines up.
  const progress = ctx.scope.progressOf(task.id)
  el.createSpan({ text: progress > 0 ? `${progress}%` : '', cls: 'pm-gantt-label-progress' })

  new IconButton(el)
    .setIcon('plus')
    .setTooltip(t('taskMenu.addSubtask'))
    .setRevealOnHover(true)
    .onClick((e) => {
      e.stopPropagation()
      openTaskModal(ctx.plugin, project, { parentId: task.id, onSave: () => ctx.onRefresh() })
    })
}
