import { type Task, formatDateLong } from '@dotpm/core'
import type { DueUrgency } from '../dueChip'
import { renderDueChip } from '../dueChip'
import { Chip } from '#primitives/Chip'
import { safeAsync } from '#dom'
import { openDatePicker } from '../datePicker'

export interface DueDateCellProps {
  task: Task
  urgency: DueUrgency
  onSave: (newDate: string) => Promise<void>
}

export class DueDateCell {
  el: HTMLTableCellElement

  constructor(parentRow: HTMLElement, props: DueDateCellProps) {
    const { task } = props
    this.el = parentRow.createEl('td', { cls: 'pm-table-cell' })

    const startEdit = (anchor: HTMLElement): void => {
      openDatePicker({ anchor, value: task.due, onPick: safeAsync(props.onSave), clearable: true })
    }

    if (!task.due) {
      const chip = new Chip(this.el)
        .setLabel('—')
        .setColor('var(--text-faint)')
        .onClick((e) => {
          e.stopPropagation()
          startEdit(chip.el)
        })
      return
    }

    const chip = renderDueChip(this.el, formatDateLong(task.due), props.urgency)
    chip.onClick((e) => {
      e.stopPropagation()
      startEdit(chip.el)
    })
  }
}
