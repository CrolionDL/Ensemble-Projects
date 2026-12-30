import {
  type StatusConfig,
  type Task,
  dueUrgency,
  formatDateLong,
  getStatusConfig,
  isTerminalStatus
} from '@dotpm/core'
import { renderDueChip } from './dueChip'
import { PARENT_MILESTONE, renderMilestoneMark } from './milestoneMark'

export interface MilestoneLineRowProps {
  task: Task
  statuses: StatusConfig[]
  columnCount: number
  /** Its project, where no heading says so. */
  project?: string
  /** It is a milestone of the project above, which has a color of its own. */
  ofParent?: boolean
  /** Without it the line can't be opened. */
  onOpen?: () => void
}

/** A milestone as a line across the table, with its name, date and status. */
export class MilestoneLineRow {
  el: HTMLTableRowElement

  constructor(tbody: HTMLElement, { task, statuses, columnCount, project, ofParent, onOpen }: MilestoneLineRowProps) {
    this.el = tbody.createEl('tr', { cls: 'pm-table-row pm-milestone-line' })
    this.el.dataset.milestoneId = task.id
    this.el.toggleClass('pm-milestone-line--done', isTerminalStatus(task.status, statuses))
    this.el.toggleClass(PARENT_MILESTONE, !!ofParent)
    const inner = this.el
      .createEl('td', { attr: { colspan: String(columnCount) } })
      .createDiv('pm-milestone-line-inner')
    renderMilestoneMark(inner, task)
    if (onOpen) {
      const title = inner.createEl('button', { cls: 'pm-milestone-line-title', text: task.title })
      title.addEventListener('click', onOpen)
    } else {
      inner.createSpan({ cls: 'pm-milestone-line-title', text: task.title })
    }
    // Beside the name rather than at the far end, which a wide table has out of sight.
    renderDueChip(inner, formatDateLong(task.due), dueUrgency(task, statuses))
    const status = getStatusConfig(statuses, task.status)
    if (status) inner.createSpan({ cls: 'pm-milestone-line-note', text: status.label })
    if (project) inner.createSpan({ cls: 'pm-milestone-line-note', text: project })
    inner.createDiv('pm-milestone-line-rule')
  }
}
