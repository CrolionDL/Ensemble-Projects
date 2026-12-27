import { setIcon, setTooltip } from '#platform'
import { Popover } from '#primitives/Popover'
import { ProgressBar } from '#primitives/ProgressBar'
import { renderOptionRow } from '../properties/optionList'
import { makeInlineEdit } from './inlineEdit'

export interface ProgressCellProps {
  value: number
  color: string
  /** The values to pick from. Without them any whole percent can be typed. */
  choices?: number[]
  /** Why the value can't be set here. Leaves the cell read-only. */
  fixedReason?: string
  /** An icon after the number, for a value that comes from somewhere worth knowing. */
  mark?: string
  onSave: (value: number) => Promise<void>
}

export class ProgressCell {
  el: HTMLTableCellElement

  constructor(parentRow: HTMLElement, props: ProgressCellProps) {
    this.el = parentRow.createEl('td', { cls: 'pm-table-cell pm-table-cell-progress' })
    const bar = new ProgressBar(this.el).setValue(props.value).setColor(props.color).setShowLabel(true)
    // Kept empty too, so that the bars stay the same length down the column.
    const mark = bar.el.createSpan('pm-progress-mark')
    if (props.mark) setIcon(mark, props.mark)
    if (props.fixedReason) {
      setTooltip(bar.el, props.fixedReason)
      return
    }
    let pop: Popover | null = null
    bar.el.addEventListener('click', (e) => {
      e.stopPropagation()
      const { choices } = props
      if (!choices) {
        makeInlineEdit({
          container: this.el,
          display: bar.el,
          inputType: 'number',
          value: String(props.value),
          onSave: (v) => props.onSave(Math.max(0, Math.min(100, Math.round(parseFloat(v) || 0))))
        })
        return
      }
      if (pop?.isOpen) {
        pop.close()
        return
      }
      pop = new Popover({ anchor: bar.el, width: 120, onClose: () => (pop = null) })
      const list = pop.contentEl.createDiv('pm-pop-list')
      for (const value of choices) {
        renderOptionRow(list, {
          label: `${value}%`,
          selected: value === props.value,
          onPick: () => {
            pop?.close()
            void props.onSave(value)
          }
        })
      }
      pop.open()
    })
  }
}
