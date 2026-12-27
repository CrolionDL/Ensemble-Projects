import { t } from '@dotpm/core'

/** Let go narrower than this, a column hides. */
const HIDE_BELOW = 24

/**
 * A grip on a header's right edge that sets the column's width in px. `min` is as narrow as
 * it gets; without one it can be dragged shut, which reports null.
 */
export function attachColumnResize(
  th: HTMLElement,
  min: number | null,
  onResize: (width: number | null) => void
): HTMLElement {
  th.addClass('pm-table-th-resizable')
  const handle = th.createDiv({ cls: 'pm-table-resize', attr: { 'aria-label': t('table.resizeColumn') } })
  handle.addEventListener('click', (e) => e.stopPropagation())
  handle.addEventListener('pointerdown', (down: PointerEvent) => {
    down.preventDefault()
    down.stopPropagation()
    handle.setPointerCapture(down.pointerId)
    const table = th.closest('table')
    const headers = Array.from(th.parentElement?.children ?? []).map((cell) => cell as HTMLElement)
    const startStyles = headers.map((cell) => ({ width: cell.style.width, minWidth: cell.style.minWidth }))
    const startTableWidth = table?.offsetWidth ?? 0
    // Read before any is set, since setting one moves the rest.
    const widths = headers.map((cell) => `${cell.offsetWidth}px`)
    headers.forEach((cell, i) => cell.setCssStyles({ width: widths[i], minWidth: widths[i] }))
    const startWidth = th.offsetWidth
    let width = startWidth
    th.addClass('is-resizing')
    const move = (e: PointerEvent): void => {
      width = Math.max(min ?? 0, Math.round(startWidth + e.clientX - down.clientX))
      th.setCssStyles({ width: `${width}px`, minWidth: `${width}px` })
      table?.setCssStyles({ width: `${startTableWidth + width - startWidth}px` })
      th.toggleClass('is-hiding', width < HIDE_BELOW)
    }
    const up = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      th.removeClass('is-resizing', 'is-hiding')
      headers.forEach((cell, i) => cell.setCssStyles(startStyles[i]))
      table?.setCssStyles({ width: '' })
      if (width !== startWidth) onResize(min === null && width < HIDE_BELOW ? null : width)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
  return handle
}
