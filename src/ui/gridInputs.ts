import { type CalendarGrid, MAX_CALENDAR_GRID, calendarGrid, gridSize, t } from '@dotpm/core'
import { setIcon, setTooltip } from '@dotpm/ui'

/**
 * How many months stand beside and above each other on a page. Picked off a small map of the
 * page, or set below it: columns, then rows, by step or typed.
 */
export function renderGridInputs(
  parent: HTMLElement,
  initial: CalendarGrid,
  onChange: (grid: CalendarGrid) => void
): void {
  const root = parent.createDiv('pm-grid-inputs')
  let grid = initial
  const set = (next: CalendarGrid): void => {
    if (next !== grid) {
      grid = next
      onChange(grid)
    }
    sync()
  }

  const map = root.createDiv('pm-grid-map')
  const cells: { el: HTMLElement; column: number; row: number }[] = []
  for (let row = 1; row <= MAX_CALENDAR_GRID.rows; row++) {
    for (let column = 1; column <= MAX_CALENDAR_GRID.columns; column++) {
      const el = map.createEl('button', { cls: 'pm-grid-cell', attr: { 'aria-label': `${column} × ${row}` } })
      el.addEventListener('mouseenter', () => mark(calendarGrid(column, row)))
      el.addEventListener('click', () => set(calendarGrid(column, row)))
      cells.push({ el, column, row })
    }
  }
  map.addEventListener('mouseleave', () => mark(grid))

  const line = root.createDiv('pm-grid-line')
  const field = (key: 'columns' | 'rows'): HTMLInputElement => {
    line.createSpan({ text: t(`calendar.${key}`) })
    const box = line.createDiv('pm-grid-input')
    const step = (icon: string, by: number): void => {
      const label = `${t(`calendar.${key}`)} ${by > 0 ? '+' : '−'}1`
      const el = box.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': label } })
      setIcon(el, icon)
      setTooltip(el, label)
      el.addEventListener('click', () => {
        const size = gridSize(grid)
        size[key] += by
        set(calendarGrid(size.columns, size.rows))
      })
    }
    step('minus', -1)
    const input = box.createEl('input', {
      type: 'number',
      cls: 'pm-grid-number',
      attr: { min: '1', max: String(MAX_CALENDAR_GRID[key]), step: '1', 'aria-label': t(`calendar.${key}`) }
    })
    step('plus', 1)
    // Shows at once; what can't be used is put right on leaving the field.
    input.addEventListener('input', () => {
      if (input.value) set(calendarGrid(columns.valueAsNumber, rows.valueAsNumber))
    })
    input.addEventListener('change', () => sync())
    return input
  }
  const columns = field('columns')
  line.createSpan({ cls: 'pm-grid-times', text: '×' })
  const rows = field('rows')
  const total = root.createDiv('pm-grid-total')

  /** Shows a layout on the map, the chosen one or the one pointed at. */
  function mark(shown: CalendarGrid): void {
    const size = gridSize(shown)
    for (const { el, column, row } of cells) el.toggleClass('is-on', column <= size.columns && row <= size.rows)
    total.setText(t('calendar.months', { count: size.months }))
  }
  function sync(): void {
    const size = gridSize(grid)
    columns.value = String(size.columns)
    rows.value = String(size.rows)
    mark(grid)
  }
  sync()
}
