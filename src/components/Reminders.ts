import { type View, setIcon } from 'obsidian'
import type PMPlugin from '#main'
import { openRemindersModal } from '#modals/RemindersModal'
import type { ProjectRef, TaskRef } from '#store'
import { renderReminders } from '#ui/reminderList'
import { t, tn, today } from '@dotpm/core'
import { Popover, setTooltip } from '@dotpm/ui'

const CHECK_INTERVAL_MS = 60 * 60 * 1000
const REFRESH_DELAY_MS = 300

type Due = { task: TaskRef; project: ProjectRef }

export interface ReminderList {
  overdue: Due[]
  today: Due[]
  soon: Due[]
  /** Tasks whose progress wants a look. */
  checks: ReturnType<PMPlugin['index']['checksDue']>
}

export const reminderCount = (list: ReminderList): number =>
  list.overdue.length + list.today.length + list.soon.length + list.checks.length

/**
 * What is late, due or to be checked, behind one bell on every page of the plugin. The first
 * page looked at each day puts it in a window once; for the rest of the day the bell has it.
 */
export class Reminders {
  private readonly bells = new Set<HTMLElement>()
  private timer: number | null = null

  constructor(private plugin: PMPlugin) {}

  start(): void {
    const { plugin } = this
    plugin.register(plugin.index.onChange(() => this.refreshSoon()))
    // The day may turn while a page stays open.
    plugin.registerInterval(window.setInterval(() => this.refresh(), CHECK_INTERVAL_MS))
    plugin.registerEvent(plugin.app.workspace.on('active-leaf-change', (leaf) => this.visit(leaf?.view)))
  }

  stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.bells.clear()
  }

  list(): ReminderList {
    const { index, settings } = this.plugin
    const refs = index.projectRefs().filter((ref) => !index.isArchived(ref.path))
    const now = today().toString()
    const due = index.openTasksDue(refs, settings.notificationLeadDays)
    return {
      overdue: due.filter(({ task }) => task.due < now),
      today: due.filter(({ task }) => task.due === now),
      soon: due.filter(({ task }) => task.due > now),
      checks: index.checksDue(refs)
    }
  }

  /** Adds the bell to a page's header. */
  renderBell(parent: HTMLElement): HTMLElement {
    const bell = parent.createEl('button', { cls: 'clickable-icon pm-icon-btn pm-bell' })
    setIcon(bell.createSpan('pm-bell-icon'), 'bell')
    bell.createSpan('pm-bell-count')
    bell.addEventListener('click', () => {
      Popover.show({ anchor: bell, width: 360 }, (el, close) => renderReminders(el, this.plugin, this.list(), close))
    })
    this.bells.add(bell)
    this.update([bell])
    return bell
  }

  private refreshSoon(): void {
    this.timer ??= window.setTimeout(() => {
      this.timer = null
      this.refresh()
    }, REFRESH_DELAY_MS)
  }

  refresh(): void {
    for (const bell of this.bells) if (!bell.isConnected) this.bells.delete(bell)
    if (this.bells.size) this.update(this.bells)
  }

  private update(bells: Iterable<HTMLElement>): void {
    const on = this.plugin.settings.notificationsEnabled
    const list = this.list()
    const count = reminderCount(list)
    for (const bell of bells) {
      bell.toggleClass('pm-bell--off', !on)
      bell.toggleClass('pm-bell--some', count > 0)
      bell.toggleClass('pm-bell--late', list.overdue.length > 0)
      bell.querySelector('.pm-bell-count')?.setText(count > 99 ? '99+' : count ? String(count) : '')
      setTooltip(bell, count ? tn('reminders.count', count) : t('reminders.title'))
    }
  }

  /** Shows the day's reminders when the first of the plugin's pages is looked at. */
  visit(view: View | null | undefined): void {
    const { settings, index } = this.plugin
    const now = today().toString()
    if (!settings.notificationsEnabled || settings.lastReminderDate === now || !index.ready) return
    if (!view?.getViewType().startsWith('ensemble-')) return
    const list = this.list()
    if (!reminderCount(list)) return
    settings.lastReminderDate = now
    void this.plugin.saveSettings()
    openRemindersModal(this.plugin, list)
  }
}
