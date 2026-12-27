import { Notice } from 'obsidian'
import { safeAsync, type TimelineCfg, dateToX, xToDate, xToLastDate, getSnapPoints, snapX } from '@dotpm/ui'
import type PMPlugin from '#main'
import { type Project, type Task, parsePlainDate, t } from '@dotpm/core'

export interface DragState {
  isDragging: boolean
  dragSide: 'left' | 'right' | 'move' | null
  dragTask: Task | null
  dragStartX: number
  dragBarEl: SVGRectElement | null
  dragInitialX: number
  dragInitialW: number
  dragMoved: boolean
}

export function makeDragState(): DragState {
  return {
    isDragging: false,
    dragSide: null,
    dragTask: null,
    dragStartX: 0,
    dragBarEl: null,
    dragInitialX: 0,
    dragInitialW: 0,
    dragMoved: false
  }
}

export interface BarDragOpts {
  /** What the user grabs: an edge handle, or the bar itself to move the whole span. */
  trigger: SVGRectElement
  rect: SVGRectElement
  barGroup: SVGGElement
  task: Task
  side: 'left' | 'right' | 'move'
  x: number
  width: number
  cfg: TimelineCfg
  drag: DragState
  plugin: PMPlugin
  project: Project
  onRefresh: () => Promise<void>
}

/**
 * Dragging a bar edge moves the date that edge stands for; dragging the bar moves both and
 * keeps its length. The bar follows the pointer on its own, and the dates are written once
 * on release, so a drag costs one save.
 */
export function attachBarDrag(opts: BarDragOpts): () => void {
  const { trigger, rect, barGroup, task, side, x, width, cfg, drag, plugin, project, onRefresh } = opts
  const moving = side === 'move'
  let activeCleanup: (() => void) | null = null

  trigger.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return
    // A handle sits on the bar, which is itself draggable.
    if (!moving) e.stopPropagation()
    e.preventDefault()
    drag.isDragging = true
    drag.dragMoved = false
    drag.dragSide = side
    drag.dragTask = task
    drag.dragStartX = e.clientX
    drag.dragBarEl = rect
    drag.dragInitialX = x
    drag.dragInitialW = width

    const snapPoints = getSnapPoints(cfg)
    const snap = (value: number) => snapX(value, snapPoints, cfg.dayWidth * 0.4)
    // The days the bar stands for, which it is drawn a little inside of.
    const first = parsePlainDate(task.start) ?? parsePlainDate(task.due)
    if (!first) return
    const from = dateToX(cfg, first)
    const to = dateToX(cfg, (parsePlainDate(task.due) ?? first).add({ days: 1 }))
    /** The nearest day edge, so the bar never stands between two. */
    const edge = (value: number): number => Math.round(snap(value) / cfg.dayWidth) * cfg.dayWidth
    let left = from
    let right = to

    const restore = () => {
      if (moving) {
        barGroup.removeAttribute('transform')
        return
      }
      rect.setAttribute('x', String(drag.dragInitialX))
      rect.setAttribute('width', String(drag.dragInitialW))
      repositionBarChildren(barGroup, drag.dragInitialX, drag.dragInitialW)
    }

    const onMove = (ev: MouseEvent) => {
      if (!drag.isDragging || !drag.dragBarEl) return
      const dx = ev.clientX - drag.dragStartX
      if (Math.abs(dx) > 3) drag.dragMoved = true
      if (moving) {
        left = edge(Math.max(0, from + dx))
        right = to + left - from
        barGroup.setAttribute('transform', `translate(${left - from}, 0)`)
        return
      }
      if (side === 'left') left = Math.min(edge(Math.max(0, from + dx)), to - cfg.dayWidth)
      else right = Math.max(edge(to + dx), from + cfg.dayWidth)
      const movedX = x + left - from
      const movedW = Math.max(1, width - (left - from) + (right - to))
      drag.dragBarEl.setAttribute('x', String(movedX))
      drag.dragBarEl.setAttribute('width', String(movedW))
      repositionBarChildren(barGroup, movedX, movedW)
    }

    const onUp = safeAsync(async () => {
      activeDocument.removeEventListener('mousemove', onMove)
      activeDocument.removeEventListener('mouseup', onUp)
      if (moving) rect.classList.remove('pm-gantt-bar-grabbing')
      activeCleanup = null
      if (!drag.isDragging || !drag.dragTask || !drag.dragBarEl) return
      drag.isDragging = false
      if (!drag.dragMoved) {
        restore()
        return
      }

      const taskId = drag.dragTask.id
      const oldStart = drag.dragTask.start
      const oldDue = drag.dragTask.due
      const start = xToDate(cfg, left).toString()
      const due = xToLastDate(cfg, right).toString()
      const patch: Partial<Task> = side === 'left' ? { start } : side === 'right' ? { due } : { start, due }

      try {
        await plugin.store.updateTask(project, taskId, patch)
      } catch (err) {
        restore()
        new Notice(t('gantt.saveDateFailed'))
        console.error('GanttDragHandler: save failed', err)
        return
      }
      const redoPatch: Partial<Task> = { ...patch }
      plugin.pushUndo({
        undo: async () => {
          await plugin.store.updateTask(project, taskId, { start: oldStart, due: oldDue })
          if (plugin.store.configFor(project).autoSchedule) {
            new Notice(t('gantt.datesReverted'))
          }
          await onRefresh()
        },
        redo: async () => {
          await plugin.store.updateTask(project, taskId, redoPatch)
          await plugin.store.scheduleAfterChange(project, taskId)
          await onRefresh()
        }
      })
      await plugin.store.scheduleAfterChange(project, taskId)
      await onRefresh()
    })

    if (moving) rect.classList.add('pm-gantt-bar-grabbing')
    activeDocument.addEventListener('mousemove', onMove)
    activeDocument.addEventListener('mouseup', onUp)
    activeCleanup = () => {
      activeDocument.removeEventListener('mousemove', onMove)
      activeDocument.removeEventListener('mouseup', onUp)
    }
  })

  return () => {
    if (activeCleanup) {
      activeCleanup()
      activeCleanup = null
      drag.isDragging = false
      drag.dragBarEl = null
    }
  }
}

const HANDLE_W = 8

/** Keeps the label, handles, and progress overlay on the bar while it resizes. */
function repositionBarChildren(barGroup: SVGGElement, newX: number, newW: number): void {
  const label = barGroup.querySelector('.pm-gantt-bar-label')
  if (label) {
    label.setAttribute('x', String(newX + 8))
    if (newW <= 55) {
      label.setAttribute('visibility', 'hidden')
    } else {
      label.removeAttribute('visibility')
    }
  }

  const handles = barGroup.querySelectorAll('.pm-gantt-drag-handle')
  if (handles.length === 2) {
    handles[0].setAttribute('x', String(newX))
    handles[1].setAttribute('x', String(newX + newW - HANDLE_W))
  }

  const progress = barGroup.querySelector('.pm-gantt-bar-progress')
  if (progress) {
    progress.setAttribute('x', String(newX))
    progress.setAttribute('width', String((Number(progress.getAttribute('data-percent')) / 100) * newW))
  }

  const icon = barGroup.querySelector('.pm-gantt-bar-icon')
  if (icon) {
    icon.setAttribute('x', String(newX + newW + 4))
  }
}
