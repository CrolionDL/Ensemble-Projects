import { Notice } from 'obsidian'
import { safeAsync, svgEl } from '@dotpm/ui'
import { t } from '@dotpm/core'
import { type TaskLink, linkProblem, setLink } from './dependencyEdits'
import type { RendererContext } from './GanttRenderer'

export type LinkSide = 'left' | 'right'

export interface LinkState {
  /** The dot picked first when linking by two clicks. */
  picked: { taskId: string; side: LinkSide; dotEl: SVGElement } | null
  /** Ends a drag in progress without linking. */
  stopDrag: (() => void) | null
}

export function makeLinkState(): LinkState {
  return { picked: null, stopDrag: null }
}

export function cancelLink(link: LinkState): void {
  link.picked?.dotEl.classList.remove('pm-gantt-link-dot--active')
  link.picked?.dotEl.closest('svg')?.classList.remove('pm-gantt-linking')
  link.picked = null
  link.stopDrag?.()
}

/** The right side of a task leads to what follows it, the left side to what it waits for. */
function linkFrom(taskId: string, side: LinkSide, otherId: string): TaskLink {
  return side === 'right' ? { from: taskId, to: otherId } : { from: otherId, to: taskId }
}

function createLink(ctx: RendererContext, link: TaskLink): void {
  const problem = linkProblem(ctx.plugin, ctx.scope, link)
  // The two bars can belong to different projects, and the dependency belongs to the successor's.
  const project = ctx.scope.projectOf(link.to)
  if (problem || !project) {
    new Notice(problem ?? t('gantt.linkGone'))
    return
  }
  safeAsync(async () => {
    try {
      await setLink(ctx.plugin, project, link, true, ctx.onRefresh)
    } catch (err) {
      new Notice(t('gantt.linkSaveFailed'))
      console.error('GanttLinkHandler: save failed', err)
    }
  })()
}

/** Linking by two clicks, for bars too far apart to drag between. */
function pickDot(dotEl: SVGElement, taskId: string, side: LinkSide, ctx: RendererContext): void {
  const { link } = ctx
  const first = link.picked
  if (!first) {
    link.picked = { taskId, side, dotEl }
    dotEl.classList.add('pm-gantt-link-dot--active')
    ctx.svgEl.classList.add('pm-gantt-linking')
    return
  }
  if (first.taskId !== taskId && first.side === side) {
    new Notice(t('gantt.linkDirection'))
    return
  }
  cancelLink(link)
  if (first.taskId !== taskId) createLink(ctx, linkFrom(first.taskId, first.side, taskId))
}

/** How far the pointer goes before a press on a dot is a drag rather than a click. */
const DRAG_START = 4

/**
 * Pulls a line from a dot to another bar or milestone; letting go anywhere on it makes the
 * link. What the pointer is over says beforehand whether it can.
 */
export function attachLinkDot(
  dotEl: SVGElement,
  taskId: string,
  side: LinkSide,
  origin: { x: number; y: number },
  ctx: RendererContext
): void {
  const { link, svgEl: svg } = ctx
  let dragged = false

  dotEl.addEventListener('click', (e: MouseEvent) => {
    e.stopPropagation()
    if (dragged) return
    pickDot(dotEl, taskId, side, ctx)
  })

  dotEl.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    link.stopDrag?.()
    dragged = false
    let line: SVGPathElement | null = null
    let hint: HTMLElement | null = null
    let target: { el: Element; id: string; problem: string | null } | null = null
    const from = ctx.scope.taskById(taskId)?.title ?? ''

    const setTarget = (el: Element | null): void => {
      if (el === (target?.el ?? null)) return
      target?.el.classList.remove('pm-gantt-link-target', 'pm-gantt-link-target--blocked')
      const id = el?.getAttribute('data-task-id')
      target = el && id ? { el, id, problem: linkProblem(ctx.plugin, ctx.scope, linkFrom(taskId, side, id)) } : null
      target?.el.classList.add(target.problem ? 'pm-gantt-link-target--blocked' : 'pm-gantt-link-target')
    }
    const hintText = (): string => {
      if (!target) return t(side === 'right' ? 'gantt.linkToSuccessor' : 'gantt.linkToPredecessor')
      if (target.problem) return target.problem
      const other = ctx.scope.taskById(target.id)?.title ?? ''
      return t('gantt.linkArrow', side === 'right' ? { from, to: other } : { from: other, to: from })
    }

    const onMove = (ev: MouseEvent): void => {
      if (!line || !hint) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_START) return
        dragged = true
        cancelPicked()
        line = svgEl('path', { class: 'pm-gantt-link-line' })
        svg.appendChild(line)
        svg.classList.add('pm-gantt-linking')
        hint = activeDocument.body.createDiv('pm-gantt-link-hint')
      }
      const over = ev.target as Node | null
      const group = over?.instanceOf(Element) ? over.closest('.pm-gantt-bar-group') : null
      setTarget(group && svg.contains(group) && group.getAttribute('data-task-id') !== taskId ? group : null)

      // Read each time: the timeline can scroll under a drag.
      const box = svg.getBoundingClientRect()
      const x = ev.clientX - box.left
      const y = ev.clientY - box.top
      const bend = Math.max(Math.abs(x - origin.x) / 2, 24) * (side === 'right' ? 1 : -1)
      line.setAttribute('d', `M ${origin.x} ${origin.y} C ${origin.x + bend} ${origin.y}, ${x - bend} ${y}, ${x} ${y}`)
      line.classList.toggle('pm-gantt-link-line--blocked', Boolean(target?.problem))
      hint.setText(hintText())
      hint.toggleClass('pm-gantt-link-hint--blocked', Boolean(target?.problem))
      // Beside the pointer, on whichever side has room.
      const { innerWidth, innerHeight } = activeWindow
      const leftwards = ev.clientX > innerWidth / 2
      const upwards = ev.clientY > innerHeight - 60
      hint.setCssStyles({
        left: leftwards ? 'auto' : `${ev.clientX + 14}px`,
        right: leftwards ? `${innerWidth - ev.clientX + 14}px` : 'auto',
        top: `${ev.clientY + (upwards ? -40 : 14)}px`
      })
    }
    const cancelPicked = (): void => {
      const stop = link.stopDrag
      link.stopDrag = null
      cancelLink(link)
      link.stopDrag = stop
    }
    const stop = (): void => {
      activeDocument.removeEventListener('mousemove', onMove)
      activeDocument.removeEventListener('mouseup', onUp)
      setTarget(null)
      line?.remove()
      hint?.remove()
      if (line) svg.classList.remove('pm-gantt-linking')
      link.stopDrag = null
    }
    const onUp = (): void => {
      const dropped = target
      stop()
      if (dropped) createLink(ctx, linkFrom(taskId, side, dropped.id))
    }
    activeDocument.addEventListener('mousemove', onMove)
    activeDocument.addEventListener('mouseup', onUp)
    link.stopDrag = stop
  })
}
