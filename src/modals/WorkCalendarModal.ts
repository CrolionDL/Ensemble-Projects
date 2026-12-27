import { ButtonComponent, ExtraButtonComponent, Modal, setIcon } from 'obsidian'
import type PMPlugin from '#main'
import {
  Temporal,
  formatDateLong,
  knowsHolidays,
  parsePlainDate,
  setWorkDay,
  t,
  tn,
  today,
  weekdayNames,
  workCalendar,
  workDayText
} from '@dotpm/core'
import { safeAsync, setTooltip } from '@dotpm/ui'

/** What pressing a day does: turn it round, or make it what was picked beforehand. */
type Brush = 'toggle' | 'worked' | 'off' | 'default'
/** What a day becomes: off, worked, or as the calendar has it without changes by hand. */
type Paint = boolean | 'default'

/** A year of days off and working days, changed by pressing a day or dragging over several. */
class WorkCalendarModal extends Modal {
  private changed = false
  private brush: Brush = 'toggle'
  private painting: Paint | null = null
  private readonly endPaint = (): void => {
    if (this.painting === null) return
    this.painting = null
    this.render()
  }

  constructor(
    private plugin: PMPlugin,
    private year: number
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-work-modal')
    this.setTitle(t('workdays.calendar'))
    this.contentEl.ownerDocument.addEventListener('pointerup', this.endPaint)
    this.render()
  }

  onClose(): void {
    this.contentEl.ownerDocument.removeEventListener('pointerup', this.endPaint)
    this.contentEl.empty()
    if (!this.changed) return
    safeAsync(async () => {
      await this.plugin.saveSettings()
      this.plugin.refreshViews()
    })()
  }

  private render(): void {
    const { contentEl, year } = this
    const { settings } = this.plugin
    const scroll = contentEl.querySelector('.pm-work-year')?.scrollTop ?? 0
    contentEl.empty()
    const calendar = workCalendar(settings)

    const nav = contentEl.createDiv('pm-week-nav')
    const arrow = (icon: string, tip: string, by: number): void => {
      new ExtraButtonComponent(nav)
        .setIcon(icon)
        .setTooltip(tip)
        .onClick(() => {
          this.year += by
          this.render()
        })
    }
    arrow('chevron-left', t('workdays.previousYear'), -1)
    nav.createSpan({ cls: 'pm-week-date', text: t('workdays.year', { year: String(year) }) })
    arrow('chevron-right', t('workdays.nextYear'), 1)
    nav.createSpan({ cls: 'pm-card-note', text: tn('workdays.inYear', calendar.daysIn(year)) })
    const byHand = [...settings.holidays, ...settings.workdays].filter((day) => day.startsWith(`${year}-`))
    if (byHand.length) {
      const reset = new ButtonComponent(nav).setButtonText(tn('workdays.reset', byHand.length)).onClick(() => {
        const others = (day: string): boolean => !day.startsWith(`${year}-`)
        settings.holidays = settings.holidays.filter(others)
        settings.workdays = settings.workdays.filter(others)
        this.changed = true
        this.render()
      })
      reset.buttonEl.addClass('pm-work-reset')
    }

    contentEl.createDiv({ cls: 'pm-baseline-intro', text: t('workdays.hint') })
    if (!knowsHolidays(settings.holidayRegion, year)) {
      contentEl.createDiv({ cls: 'pm-work-unknown', text: t('workdays.unknownYear', { year: String(year) }) })
    }
    const brushes = contentEl.createDiv('pm-work-brushes')
    brushes.createSpan({ cls: 'pm-card-note', text: t('workdays.brush') })
    const group = brushes.createDiv({ cls: 'pm-work-brush-group', attr: { role: 'radiogroup' } })
    for (const [id, label, look] of [
      ['toggle', t('workdays.brushToggle'), 'repeat'],
      ['worked', t('workdays.brushWorked'), 'briefcase'],
      ['off', t('workdays.brushOff'), 'coffee'],
      ['default', t('workdays.brushDefault'), 'rotate-ccw']
    ] as const) {
      const button = group.createEl('button', { cls: 'pm-work-brush', attr: { role: 'radio' } })
      setIcon(button.createSpan('pm-work-brush-icon'), look)
      button.createSpan({ text: label })
      button.setAttribute('aria-checked', String(this.brush === id))
      button.addEventListener('click', () => {
        this.brush = id
        for (const other of group.children) other.setAttribute('aria-checked', String(other === button))
      })
    }
    const legend = contentEl.createDiv('pm-work-legend')
    for (const [cls, label] of [
      ['', t('workdays.dayWorked')],
      ['pm-work-day--off', t('workdays.dayOff')],
      ['pm-work-day--holiday', t('workdays.publicHoliday')],
      ['pm-work-day--worked', t('workdays.exchangeDay')],
      ['pm-work-day--manual', t('workdays.byHand')]
    ]) {
      const entry = legend.createSpan('pm-work-legend-entry')
      entry.createSpan({ cls: `pm-work-day pm-work-swatch ${cls}`.trim(), text: '1' })
      entry.createSpan({ text: label })
    }

    const months = contentEl.createDiv('pm-work-year')
    for (let month = 1; month <= 12; month++) this.renderMonth(months, month)
    months.scrollTop = scroll
    months.addEventListener('pointerdown', (e) => this.press(e))
    months.addEventListener('pointerover', (e) => this.paint(e.target, this.painting))
    months.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const day = this.dayAt(e.target)
      if (!day) return
      e.preventDefault()
      this.paint(e.target, this.paintFor(day))
      this.render()
      this.contentEl.querySelector<HTMLElement>(`[data-date="${day.toString()}"]`)?.focus()
    })
  }

  private renderMonth(parent: HTMLElement, month: number): void {
    const block = parent.createDiv('pm-work-month')
    const first = Temporal.PlainDate.from({ year: this.year, month, day: 1 })
    block.createDiv({ cls: 'pm-work-month-name', text: t('workdays.month', { month }) })
    const grid = block.createDiv('pm-work-days')
    for (const name of weekdayNames()) grid.createSpan({ cls: 'pm-work-weekday', text: name })
    for (let day = 1; day <= first.daysInMonth; day++) {
      const date = first.with({ day })
      const cell = grid.createEl('button', { text: String(day), attr: { 'data-date': date.toString() } })
      if (day === 1) cell.style.gridColumnStart = String(date.dayOfWeek)
      this.dress(cell, date)
    }
  }

  private dress(cell: HTMLElement, date: Temporal.PlainDate): void {
    const day = workCalendar(this.plugin.settings).day(date)
    cell.className = 'pm-work-day'
    cell.toggleClass('pm-work-day--off', day.off)
    cell.toggleClass('pm-work-day--holiday', day.off && day.special && !day.manual)
    cell.toggleClass('pm-work-day--worked', !day.off && day.special && !day.manual)
    cell.toggleClass('pm-work-day--manual', day.manual)
    cell.toggleClass('pm-work-day--today', date.equals(today()))
    cell.setAttribute('aria-pressed', String(day.off))
    const what = workDayText(day) || t(day.off ? 'workdays.dayOff' : 'workdays.dayWorked')
    setTooltip(cell, `${formatDateLong(date.toString())} · ${what}`)
  }

  private dayAt(target: EventTarget | null): Temporal.PlainDate | null {
    return parsePlainDate((target as HTMLElement | null)?.closest?.<HTMLElement>('.pm-work-day')?.dataset.date ?? '')
  }

  private paintFor(day: Temporal.PlainDate): Paint {
    if (this.brush === 'default') return 'default'
    return this.brush === 'toggle' ? !workCalendar(this.plugin.settings).isOff(day) : this.brush === 'off'
  }

  private press(e: PointerEvent): void {
    const day = e.button === 0 ? this.dayAt(e.target) : null
    if (!day) return
    this.painting = this.paintFor(day)
    this.paint(e.target, this.painting)
  }

  private paint(target: EventTarget | null, to: Paint | null): void {
    const day = this.dayAt(target)
    if (to === null || !day) return
    const { settings } = this.plugin
    const calendar = workCalendar(settings)
    const now = calendar.day(day)
    if (to === 'default' ? !now.manual : now.off === to) return
    setWorkDay(settings, day, to === 'default' ? calendar.day(day, true).off : to)
    this.changed = true
    const cell = (target as HTMLElement).closest<HTMLElement>('.pm-work-day')
    if (cell) this.dress(cell, day)
  }
}

export const openWorkCalendar = (plugin: PMPlugin, year = today().year): void =>
  new WorkCalendarModal(plugin, year).open()
