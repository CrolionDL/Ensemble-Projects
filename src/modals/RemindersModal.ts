import { ButtonComponent, Modal } from 'obsidian'
import type PMPlugin from '#main'
import type { ReminderList } from '../components/Reminders'
import { renderReminders } from '#ui/reminderList'
import { t } from '@dotpm/core'

/** The day's reminders, shown once. */
class RemindersModal extends Modal {
  constructor(
    private plugin: PMPlugin,
    private list: ReminderList
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-reminders-modal')
    this.setTitle(t('reminders.daily'))
    renderReminders(this.contentEl.createDiv('pm-reminders-body'), this.plugin, this.list, () => this.close())
    const foot = this.contentEl.createDiv('pm-reminders-foot')
    foot.createSpan({ cls: 'pm-modal-hint', text: t('reminders.onceHint') })
    new ButtonComponent(foot)
      .setButtonText(t('reminders.gotIt'))
      .setCta()
      .onClick(() => this.close())
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

export const openRemindersModal = (plugin: PMPlugin, list: ReminderList): void =>
  new RemindersModal(plugin, list).open()
