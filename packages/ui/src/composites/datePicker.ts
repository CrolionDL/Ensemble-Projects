import { setIcon } from '#platform'
import { IconButton } from '#primitives/IconButton'
import { Popover } from '#primitives/Popover'
import { createDateInput } from '#primitives/dateInput'
import { Temporal, formatDateLong, formatMonth, parsePlainDate, t, today, weekdayNames } from '@dotpm/core'

export interface DatePickerOpts {
  anchor: HTMLElement
  /** `YYYY-MM-DD`, or '' for none, when the picker offers today. */
  value: string
  /** Called once, and only with another date than `value`; '' when cleared. */
  onPick: (value: string) => void
  /** Offers to clear a date that is set. */
  clearable?: boolean
}

/** Half a year typed so far is a year too, which nobody plans in. */
const FIRST_YEAR = 1000

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

/**
 * Every date in the plugin is set here: a field to type in, today at the press of its icon, and
 * a month to pick from. With no date yet the field holds today, which Enter takes. Clicking
 * elsewhere keeps what was typed and nothing else, so a look at the picker sets no date.
 */
export function openDatePicker(opts: DatePickerOpts): Popover {
  const now = today()
  const start = parsePlainDate(opts.value) ?? now
  let shown = start
  let typed = false

  const pop = new Popover({
    anchor: opts.anchor,
    width: 236,
    onClose: (escaped) => {
      if (escaped || !typed) return
      const value = entered()
      if (value !== null) commit(value)
    }
  })
  pop.contentEl.addClass('pm-date-pop')

  const commit = (value: string): void => {
    if (value !== opts.value) opts.onPick(value)
  }
  const pick = (value: string): void => {
    typed = false
    pop.close()
    commit(value)
  }

  const row = pop.contentEl.createDiv('pm-date-field')
  const field = createDateInput(row, 'pm-pop-field')
  field.value = start.toString()
  /** What the field says, or null while that is no whole date. */
  const entered = (): string | null => {
    if (!field.value) return field.validity.badInput ? null : ''
    const date = parsePlainDate(field.value)
    return date && date.year >= FIRST_YEAR ? field.value : null
  }
  field.addEventListener('input', () => {
    typed = true
    const date = parsePlainDate(entered() ?? '')
    if (date) draw(date)
  })
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const value = entered()
    if (value !== null) pick(value)
  })
  new IconButton(row)
    .setIcon('calendar-check')
    .setTooltip(t('dates.today'))
    .onClick(() => pick(now.toString()))

  const head = pop.contentEl.createDiv('pm-date-head')
  const step = (months: number, icon: string, label: string): void => {
    new IconButton(head)
      .setIcon(icon)
      .setTooltip(label)
      .onClick(() => draw(shown.add({ months })))
  }
  step(-1, 'chevron-left', t('dates.previousMonth'))
  const month = head.createSpan('pm-date-month')
  step(1, 'chevron-right', t('dates.nextMonth'))

  const names = pop.contentEl.createDiv('pm-date-grid pm-date-weekdays')
  for (const name of weekdayNames()) names.createSpan({ text: name })
  const grid = pop.contentEl.createDiv('pm-date-grid')

  /** Shows the month of `date`, with it as the day chosen in the field where the two agree. */
  const draw = (date: Temporal.PlainDate): void => {
    shown = date
    month.setText(formatMonth(date))
    grid.empty()
    const first = date.with({ day: 1 })
    const from = first.subtract({ days: first.dayOfWeek - 1 })
    // Always six weeks, so the panel keeps its height from month to month.
    for (let i = 0; i < 42; i++) {
      const day = from.add({ days: i })
      const iso = day.toString()
      const cell = grid.createEl('button', {
        cls: 'pm-date-day',
        text: String(day.day),
        attr: { 'data-date': iso, 'aria-label': formatDateLong(iso), tabindex: day.equals(date) ? '0' : '-1' }
      })
      cell.toggleClass('pm-date-day--outside', day.month !== date.month)
      cell.toggleClass('pm-date-day--today', day.equals(now))
      cell.toggleClass('pm-date-day--chosen', iso === field.value)
      if (iso === field.value) cell.setAttribute('aria-pressed', 'true')
      cell.addEventListener('click', () => pick(iso))
    }
  }
  grid.addEventListener('keydown', (e) => {
    const on = parsePlainDate((e.target as HTMLElement).dataset.date ?? '')
    if (!on || !(e.key in ARROWS)) return
    e.preventDefault()
    const next = on.add({ days: ARROWS[e.key] })
    draw(next)
    grid.querySelector<HTMLElement>(`[data-date="${next.toString()}"]`)?.focus()
  })
  draw(start)

  if (opts.clearable && opts.value) {
    const clear = pop.contentEl.createEl('button', { cls: 'pm-pop-item pm-pop-item--center pm-pop-item--danger' })
    setIcon(clear.createSpan('pm-glyph-icon'), 'x')
    clear.createSpan({ text: t('common.clear') })
    clear.addEventListener('click', () => pick(''))
  }

  pop.open()
  field.focus()
  return pop
}
