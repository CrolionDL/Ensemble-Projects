// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import type { View } from 'obsidian'
import { beforeEach, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { openRemindersModal } from '#modals/RemindersModal'
import { today } from '@dotpm/core'
import { Reminders } from './Reminders'

vi.mock('#ui/reminderList', () => ({ renderReminders: vi.fn<() => void>() }))
vi.mock('#modals/RemindersModal', () => ({ openRemindersModal: vi.fn<() => void>() }))

const day = (days: number): string => today().add({ days }).toString()
const view = (type: string): View => ({ getViewType: () => type }) as unknown as View
let settings: { notificationsEnabled: boolean; notificationLeadDays: number; lastReminderDate: string }
let dues: string[]
let reminders: Reminders

beforeEach(() => {
  vi.mocked(openRemindersModal).mockClear()
  settings = { notificationsEnabled: true, notificationLeadDays: 2, lastReminderDate: '' }
  dues = [day(-3), day(0), day(1)]
  const index = {
    ready: true,
    projectRefs: () => [],
    isArchived: () => false,
    openTasksDue: () => dues.map((due) => ({ task: { due }, project: {} })),
    checksDue: () => []
  }
  reminders = new Reminders({ settings, index, saveSettings: () => Promise.resolve() } as unknown as PMPlugin)
})

it('counts what is late and due on the bell, and hides it when switched off', () => {
  const bell = reminders.renderBell(activeDocument.body.createDiv())
  expect(bell.querySelector('.pm-bell-count')?.textContent).toBe('3')
  expect(bell.hasClass('pm-bell--late')).toBe(true)
  dues = [day(1)]
  reminders.refresh()
  expect(bell.querySelector('.pm-bell-count')?.textContent).toBe('1')
  expect(bell.hasClass('pm-bell--late')).toBe(false)
  settings.notificationsEnabled = false
  reminders.refresh()
  expect(bell.hasClass('pm-bell--off')).toBe(true)
})

it("comes up once a day, on the first of the plugin's pages", () => {
  reminders.visit(view('markdown'))
  expect(openRemindersModal).not.toHaveBeenCalled()
  reminders.visit(view('ensemble-dashboard'))
  reminders.visit(view('ensemble-project'))
  expect(openRemindersModal).toHaveBeenCalledOnce()
  settings.lastReminderDate = day(-1)
  reminders.visit(view('ensemble-project'))
  expect(openRemindersModal).toHaveBeenCalledTimes(2)
})

it('stays quiet with nothing to say', () => {
  dues = []
  reminders.visit(view('ensemble-dashboard'))
  expect(openRemindersModal).not.toHaveBeenCalled()
  expect(settings.lastReminderDate).toBe('')
})
