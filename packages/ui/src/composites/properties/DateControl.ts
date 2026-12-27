import { setIcon } from '#platform'
import type { Popover } from '#primitives/Popover'
import { openDatePicker } from '../datePicker'
import { formatDate, type DueTone, t } from '@dotpm/core'

export interface DateControlOpts {
  container: HTMLElement
  value: string
  onChange: (value: string) => void
  emptyLabel?: string
  /** False where there has to be a date. */
  clearable?: boolean
  hint?: { text: string; tone: DueTone } | null
}

/** A date and the picker behind it. */
export function renderDateControl(opts: DateControlOpts): void {
  const has = !!opts.value
  const trigger = opts.container.createEl('button', { cls: 'pm-prop-inline pm-prop-inline--date' })
  if (!has) trigger.addClass('pm-prop-inline--empty')
  const icon = trigger.createSpan({ cls: 'pm-glyph-icon' })
  setIcon(icon, 'calendar')
  trigger.createSpan({
    cls: 'pm-prop-inline-label',
    text: has ? formatDate(opts.value) : (opts.emptyLabel ?? t('taskForm.setDate'))
  })
  if (opts.hint) trigger.createSpan({ cls: `pm-due pm-due--${opts.hint.tone}`, text: opts.hint.text })

  let pop: Popover | null = null
  trigger.addEventListener('click', () => {
    if (pop?.isOpen) {
      pop.close()
      return
    }
    pop = openDatePicker({
      anchor: trigger,
      value: opts.value,
      onPick: opts.onChange,
      clearable: opts.clearable ?? true
    })
  })
}
