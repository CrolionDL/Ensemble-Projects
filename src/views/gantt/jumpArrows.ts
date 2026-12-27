import { type Task, formatDateShort, t } from '@dotpm/core'
import { type GanttCanvas, type GanttRow, barSpan, scaled, setIcon, setTooltip } from '@dotpm/ui'

/** How much of the chart stays between its edge and the bar an arrow brings in. */
const MARGIN = (): number => scaled(48)

/**
 * An arrow beside the name of each task whose bar has been scrolled out of view, pointing its way.
 * Clicking it scrolls the chart to the bar and lights that up. Returns the cleanup.
 */
export function attachJumpArrows(
  scrollEl: HTMLElement,
  labels: HTMLElement,
  canvas: GanttCanvas,
  rows: GanttRow[]
): () => void {
  const slots = new Map<string | undefined, HTMLElement>()
  for (const slot of labels.querySelectorAll<HTMLElement>('.pm-gantt-label-jump')) {
    slots.set(slot.closest<HTMLElement>('.pm-gantt-label-row')?.dataset.taskId, slot)
  }
  const spans = rows.flatMap(({ task }) => {
    const span = barSpan(canvas, task)
    const slot = slots.get(task.id)
    return span && slot ? [{ task, slot, span }] : []
  })
  const shown = new Map<string, { side: 'left' | 'right'; el: HTMLElement }>()

  const sync = (): void => {
    const from = scrollEl.scrollLeft
    const width = scrollEl.clientWidth
    // Not laid out yet, or hidden: nothing can be said to be out of view.
    if (!width) return
    for (const { task, slot, span } of spans) {
      const side = span.right <= from ? 'left' : span.left >= from + width ? 'right' : null
      const drawn = shown.get(task.id)
      if (drawn?.side === side) continue
      drawn?.el.remove()
      shown.delete(task.id)
      if (!side) continue
      const el = slot.createEl('button', { cls: `clickable-icon pm-gantt-jump pm-gantt-jump--${side}` })
      setIcon(el, side === 'left' ? 'arrow-left' : 'arrow-right')
      setTooltip(el, t('gantt.jumpTo', { dates: datesOf(task) }))
      el.addEventListener('click', () => {
        const room = scrollEl.clientWidth
        const size = span.right - span.left
        const left = size + 2 * MARGIN() < room ? span.left - (room - size) / 2 : span.left - MARGIN()
        scrollEl.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
        lightUp(canvas.svgEl, task.id)
      })
      shown.set(task.id, { side, el })
    }
  }

  scrollEl.addEventListener('scroll', sync)
  const resized = new ResizeObserver(sync)
  resized.observe(scrollEl)
  return () => {
    scrollEl.removeEventListener('scroll', sync)
    resized.disconnect()
  }
}

function datesOf(task: Task): string {
  const dates = task.type === 'milestone' ? [task.due || task.start] : [task.start, task.due]
  return [...new Set(dates.filter(Boolean))].map(formatDateShort).join(' – ')
}

function lightUp(svg: SVGSVGElement, taskId: string): void {
  const bar = svg.querySelector(`.pm-gantt-bar-group[data-task-id="${CSS.escape(taskId)}"]`)
  if (!bar) return
  bar.classList.add('pm-gantt-bar-group--found')
  bar.addEventListener('animationend', () => bar.classList.remove('pm-gantt-bar-group--found'), { once: true })
}
