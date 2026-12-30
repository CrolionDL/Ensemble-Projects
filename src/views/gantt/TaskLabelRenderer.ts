import { clickTarget } from '../PMViewRouter'
import {
  Chip,
  PARENT_MILESTONE,
  CollapseToggle,
  IconButton,
  type GanttGroupRow,
  labelDotClass,
  renderGroupLabel,
  renderStatusDot,
  safeAsync,
  setTooltip,
  ROW_HEIGHT,
  VALUE_GROUP,
  scaled
} from '@dotpm/ui'
import type PMPlugin from '#main'
import { type Project, type StatusConfig, type Task, t, tn } from '@dotpm/core'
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
  /** Whether rows can be dragged into another order; not while a sort decides it. */
  canReorder: boolean
  /** The rows of the project above: they stand here, but have no place in the order. */
  guests: ReadonlySet<string>
  /** Milestones are told apart by project, with those of the one above among them, rather than by status. */
  byProject: boolean
  onRefresh: () => Promise<void>
}

/** A heading: the row folds it, and a project's name opens it. */
export function renderProjectLabel(container: HTMLElement, row: GanttGroupRow, ctx: LabelContext): void {
  const { id } = row.group
  const project = ctx.scope.projects.find((entry) => entry.id === id)
  // A value's heading is no project's, so its fold is kept with the first in view.
  const keeper = project ?? (id.startsWith(VALUE_GROUP) ? ctx.scope.primary : null)
  if (!keeper) return
  const el = renderGroupLabel(container, row, {
    onToggle: safeAsync(async () => {
      toggleCollapsed(ctx.plugin.settings, keeper, id)
      await ctx.plugin.saveSettings()
      await ctx.onRefresh()
    }),
    onOpen: project
      ? safeAsync((e: MouseEvent) => ctx.plugin.router.openProjectLink(project.filePath, clickTarget(e)))
      : undefined
  })
  if (!project) return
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
  const guest = ctx.guests.has(task.id)
  const whole = ctx.scope.whole(task)
  attachTaskMenu(el, whole, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })

  if (ctx.canReorder && !guest) makeReorderable(el, task, project, ctx)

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

  if (task.type === 'milestone' && ctx.byProject) {
    el.createSpan(`${labelDotClass(task)} pm-gantt-label-dot--by-project`)
    if (ctx.scope.isParents(task.id)) {
      el.addClass(PARENT_MILESTONE)
      setTooltip(el, t('milestones.ofParent', { title: project.title }))
    }
  } else {
    renderStatusDot(el, task.status, ctx.statuses, labelDotClass(task))
  }

  // The button follows the name, and shows once the pointer is near the two.
  const name = el.createDiv('pm-gantt-label-name')
  const titleEl = name.createSpan({ text: task.title, cls: 'pm-gantt-label-title' })
  titleEl.addEventListener('click', () => {
    openTaskModal(ctx.plugin, project, { task: whole, onSave: () => ctx.onRefresh() })
  })
  if (!guest) {
    new IconButton(name)
      .setIcon('plus')
      .setTooltip(t('taskMenu.addSubtask'))
      .setRevealOnHover(true)
      .onClick((e) => {
        e.stopPropagation()
        openTaskModal(ctx.plugin, project, { parentId: task.id, onSave: () => ctx.onRefresh() })
      })
  }

  // A predecessor outside this view draws no arrow, so the row says it is there.
  const elsewhere = task.dependencies
    .filter((id) => !ctx.scope.taskById(id) && !ctx.guests.has(id))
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

  // Both drawn even when empty, so what stands before them lines up. The last is for the arrow to its bar.
  const progress = ctx.scope.progressOf(task.id)
  el.createSpan({ text: progress > 0 ? `${progress}%` : '', cls: 'pm-gantt-label-progress' })
  el.createSpan('pm-gantt-label-jump')
}

/** Dragging one row onto another puts its task before or after it. */
function makeReorderable(el: HTMLElement, task: Task, project: Project, ctx: LabelContext): void {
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
}
