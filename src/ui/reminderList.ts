import type PMPlugin from '#main'
import type { ReminderList } from '../components/Reminders'
import type { ProjectRef, TaskRef } from '#store'
import { renderCheckActions } from '../views/checks'
import { renderTaskMark } from '../views/panels'
import { dateUrgency, formatDateShort, t, today } from '@dotpm/core'
import { renderDueChip, safeAsync } from '@dotpm/ui'
import { openTaskByPath } from './ModalFactory'

/** What is late, due today, due soon and to be checked, each row opening its task. */
export function renderReminders(parent: HTMLElement, plugin: PMPlugin, list: ReminderList, close: () => void): void {
  const root = parent.createDiv('pm-reminders')
  const now = today().toString()
  const section = (title: string, count: number, late = false): boolean => {
    if (!count) return false
    const head = root.createDiv('pm-reminders-heading')
    head.createSpan({ text: title })
    head.createSpan({ cls: 'pm-reminders-count', text: String(count) }).toggleClass('is-late', late)
    return true
  }
  const row = (holder: HTMLElement, task: TaskRef, project: ProjectRef): HTMLElement => {
    const el = holder.createEl('button', { cls: 'pm-attention-row' })
    renderTaskMark(el, task, project.color)
    const text = el.createSpan('pm-attention-text')
    text.createSpan({ cls: 'pm-attention-title', text: task.title })
    text.createSpan({ cls: 'pm-attention-project', text: project.title })
    el.addEventListener(
      'click',
      safeAsync(async () => {
        close()
        await openTaskByPath(plugin, task.path)
      })
    )
    return el
  }
  for (const [key, late] of [
    ['overdue', true],
    ['today', false],
    ['soon', false]
  ] as const) {
    const due = list[key]
    if (!section(t(`reminders.${key}`), due.length, late)) continue
    for (const { task, project } of due) {
      renderDueChip(row(root, task, project), formatDateShort(task.due), dateUrgency(task.due, task.due < now), 'sm')
    }
  }
  if (section(t('check.title'), list.checks.length)) {
    for (const { task, project, days } of list.checks) {
      const line = root.createDiv('pm-check-row')
      row(line, task, project)
      renderCheckActions(line, plugin, project, task, days)
    }
  }
  if (!root.childElementCount) root.createDiv({ cls: 'pm-pop-empty', text: t('reminders.none') })
}
