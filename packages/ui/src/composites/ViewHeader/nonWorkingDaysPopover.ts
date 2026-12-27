import { Checkbox } from '#primitives/Checkbox'
import { Popover } from '#primitives/Popover'
import { type NonWorkingDays, t } from '@dotpm/core'
import { renderAddButton } from '../addButton'

export interface NonWorkingDaysProps {
  /** Edited in place. */
  days: NonWorkingDays
  onChange: () => void
  /** Opens the calendar that says which days are off. */
  onCalendar: () => void
}

/** Whether the timeline leaves out weekends and holidays, and the way to what counts as one. */
export function renderNonWorkingDaysPanel(parent: HTMLElement, props: NonWorkingDaysProps): void {
  const body = parent.createDiv('pm-days-pop')
  const { days } = props
  const toggle = (key: keyof NonWorkingDays, label: string): void => {
    const row = body.createEl('label', { cls: 'pm-group-row' })
    row.createSpan({ cls: 'pm-group-label', text: label })
    new Checkbox(row).setChecked(!!days[key]).onChange((checked) => {
      if (checked) days[key] = true
      else Reflect.deleteProperty(days, key)
      props.onChange()
    })
  }
  toggle('weekends', t('timeline.hideWeekends'))
  toggle('holidays', t('timeline.hideHolidays'))
  renderAddButton(body.createDiv('pm-days-list'), t('workdays.open'), props.onCalendar)
}

/** The non-working days panel in a popover under `anchor`. */
export const openNonWorkingDaysPopover = (anchor: HTMLElement, props: NonWorkingDaysProps): Popover =>
  Popover.show({ anchor, width: 280 }, (el) => renderNonWorkingDaysPanel(el, props))
