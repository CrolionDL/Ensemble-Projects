import {
  type MessageKey,
  type Recurrence,
  type Task,
  REPEAT_INTERVALS,
  formatDateLong,
  nextRepeats,
  repeatBase,
  t
} from '@dotpm/core'
import { ChipButton, renderDateControl } from '@dotpm/ui'

const NAMES = {
  daily: 'taskForm.repeatDaily',
  weekly: 'taskForm.repeatWeekly',
  monthly: 'taskForm.repeatMonthly',
  yearly: 'taskForm.repeatYearly'
} as const satisfies Record<Recurrence['interval'], MessageKey>

const NEXT = 3

/** How often a task comes round, until when, and the days that makes. */
export function renderRepeatPanel(container: HTMLElement, task: Task): void {
  const section = container.createDiv('pm-modal-section pm-repeat')
  section
    .createDiv('pm-modal-section-header')
    .createEl('h4', { text: t('taskForm.repeat'), cls: 'pm-modal-section-title' })
  const body = section.createDiv('pm-repeat-body')

  const change = (patch: Partial<Recurrence>): void => {
    const { interval = 'weekly', every = 1, endDate } = { ...task.recurrence, ...patch }
    task.recurrence = { interval, every, ...(endDate && { endDate }) }
    draw()
  }

  const draw = (): void => {
    body.empty()
    const { recurrence } = task
    const choices = body.createDiv('pm-repeat-choices')
    const choice = (label: string, active: boolean, onPick: () => void): void => {
      new ChipButton(choices).setVariant('outline').setLabel(label).setActive(active).onClick(onPick)
    }
    choice(t('taskForm.repeatNone'), !recurrence, () => {
      task.recurrence = undefined
      draw()
    })
    for (const interval of REPEAT_INTERVALS) {
      choice(t(NAMES[interval]), recurrence?.interval === interval, () => change({ interval }))
    }
    if (!recurrence) return

    const row = body.createDiv('pm-repeat-row')
    const every = row.createEl('label', { cls: 'pm-repeat-every' })
    every.createSpan({ cls: 'pm-repeat-label', text: t('repeat.every') })
    const input = every.createEl('input', { type: 'number', cls: 'pm-prop-text', attr: { min: '1', step: '1' } })
    input.value = String(recurrence.every || 1)
    input.addEventListener('change', () => change({ every: Math.max(Math.round(input.valueAsNumber) || 1, 1) }))
    every.createSpan({ text: t(`repeat.unit.${recurrence.interval}`) })
    const until = row.createDiv('pm-repeat-until')
    until.createSpan({ cls: 'pm-repeat-label', text: t('repeat.until') })
    renderDateControl({
      container: until,
      value: recurrence.endDate ?? '',
      emptyLabel: t('repeat.never'),
      onChange: (endDate) => change({ endDate })
    })

    const base = repeatBase(task)
    const next = body.createDiv('pm-repeat-next')
    next.createSpan({ cls: 'pm-repeat-label', text: t('repeat.next') })
    if (!base) {
      next.createSpan({ text: t('repeat.noDate') })
    } else {
      const days = nextRepeats(recurrence, base, NEXT)
      for (const day of days) next.createSpan({ cls: 'pm-repeat-day', text: formatDateLong(day.toString()) })
      if (!days.length) next.createSpan({ text: t('repeat.over') })
    }
    body.createDiv({ cls: 'pm-modal-hint', text: t('repeat.hint') })
  }
  draw()
}
