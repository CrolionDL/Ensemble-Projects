import type { App } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { importSettingsText } from '#modals/SettingsImportModal'
import { ProjectStore, VaultIndex } from '#store'
import { type FakeVault, makeFakeApp } from '#test/fakeVault'
import { DEFAULT_SETTINGS, type PMSettings, defaultPriorities, defaultStatuses } from '@dotpm/core'
import { parseTransfer, serializeSettings } from './SettingsTransfer'

vi.mock('#ui/uiScale', () => ({ applyUiScale: () => {}, UI_SCALES: [100] }))

const TOKEN = 'very-secret-token-0123456789'

const fresh = (): PMSettings => ({
  ...structuredClone(DEFAULT_SETTINGS),
  statuses: defaultStatuses(),
  priorities: defaultPriorities(),
  localApiToken: TOKEN,
  localApiEnabled: true,
  localApiPort: 27199
})

function customized(): PMSettings {
  const settings = fresh()
  settings.statuses[1].label = 'Doing'
  settings.statuses.push({
    id: 'status-x',
    label: 'Waiting',
    color: '#123456',
    icon: 'clock',
    complete: false,
    category: 'not-started'
  })
  settings.customFields = [{ id: 'f1', name: 'Phase', type: 'select', options: ['A', 'B'], filterable: false }]
  settings.globalTeamMembers = ['[[People/Ann|Ann]]']
  settings.progressScale = [0, 30, 70, 100]
  settings.progressCeiling = 80
  settings.holidays = ['2026-10-01']
  settings.excludedFolders = ['Templates']
  settings.defaultFields = { table: { visible: ['status', 'due'], widths: { status: 120 } } }
  settings.uiScale = 140
  return settings
}

describe('settings transfer', () => {
  let vault: FakeVault
  let plugin: PMPlugin
  let settings: PMSettings
  const saveSettings = vi.fn<() => Promise<void>>()
  const yes = { confirm: async () => true, ask: async () => null }

  beforeEach(() => {
    const fake = makeFakeApp({ liveMetadataCache: true })
    vault = fake.vault
    settings = fresh()
    const app = fake.app as unknown as App
    const index = new VaultIndex(app, () => settings)
    saveSettings.mockReset().mockResolvedValue()
    plugin = {
      app,
      settings,
      index,
      store: new ProjectStore(app, () => settings, index),
      saveSettings,
      autoArchiver: { check: async () => {} },
      refreshViews: () => {}
    } as unknown as PMPlugin
  })

  it('leaves the token, the API switches and this device’s state out of the file', () => {
    const text = serializeSettings({ ...customized(), collapsedProjects: ['Private/Path.md'] }, '1.0.0')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('localApi')
    expect(text).not.toContain('Private/Path.md')
  })

  it('gives the same settings back, and keeps the API settings of the machine it lands on', async () => {
    const source = customized()
    const text = serializeSettings(source, '1.0.0')
    settings.localApiToken = 'this-machines-own-token'
    settings.localApiEnabled = false
    settings.localApiPort = 27150
    expect(await importSettingsText(plugin, text, yes)).toBe(true)
    expect(serializeSettings(settings, '1.0.0')).toBe(text)
    expect(settings).toEqual({
      ...source,
      localApiToken: 'this-machines-own-token',
      localApiEnabled: false,
      localApiPort: 27150
    })
    expect(saveSettings).toHaveBeenCalledOnce()
  })

  it('ignores API settings someone wrote into the file', async () => {
    const file = JSON.parse(serializeSettings(customized(), '1.0.0')) as { settings: Record<string, unknown> }
    Object.assign(file.settings, { localApiToken: 'planted', localApiEnabled: false, localApiPort: 1 })
    await importSettingsText(plugin, JSON.stringify(file), yes)
    expect(settings).toMatchObject({ localApiToken: TOKEN, localApiEnabled: true, localApiPort: 27199, uiScale: 140 })
  })

  const edited = (change: (file: { version: number; settings: Record<string, unknown> }) => void): string => {
    const file = JSON.parse(serializeSettings(customized(), '1.0.0')) as Parameters<typeof change>[0]
    change(file)
    return JSON.stringify(file)
  }
  it.each([
    ['text that is not JSON', '{ "type": '],
    ['another JSON file', '{"statuses": []}'],
    ['JSON null', 'null'],
    ['a newer format', edited((file) => (file.version = 99))],
    ['no settings', edited((file) => (file.settings = {}))],
    ['an empty status list', edited((file) => (file.settings.statuses = []))],
    ['a repeated status id', edited((file) => (file.settings.statuses = [...defaultStatuses(), defaultStatuses()[0]]))],
    ['a colour that is none', edited((file) => (file.settings.priorities = [{ id: 'a', label: 'A', color: 'no' }]))],
    ['a limit past 100', edited((file) => (file.settings.progressCeiling = 101))],
    ['one wrong type among good values', edited((file) => (file.settings.autoSchedule = 'yes'))],
    ['an unknown choice', edited((file) => (file.settings.defaultView = 'calendar'))]
  ])('refuses %s and changes nothing', async (_name, text) => {
    const before = structuredClone(settings)
    const confirm = vi.fn<() => Promise<boolean>>()
    expect(await importSettingsText(plugin, text, { ...yes, confirm })).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
    expect(settings).toEqual(before)
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('names the settings that are wrong', () => {
    expect(parseTransfer(edited((file) => (file.settings.autoSchedule = 'yes'))).error).toContain('Auto-schedul')
  })

  it('changes nothing when declined, and puts the settings back when saving fails', async () => {
    const before = structuredClone(settings)
    const text = serializeSettings(customized(), '1.0.0')
    expect(await importSettingsText(plugin, text, { ...yes, confirm: async () => false })).toBe(false)
    expect(settings).toEqual(before)
    saveSettings.mockRejectedValue(new Error('read-only'))
    await expect(importSettingsText(plugin, text, yes)).rejects.toThrow('read-only')
    expect(settings).toEqual(before)
  })

  it('asks for replacements when the imported list drops a status in use', async () => {
    await vault.create('A/A.md', '---\npm-project: true\nid: A\ntitle: A\ntaskIds: []\n---\n')
    await vault.create(
      'A/_tasks/a1.md',
      '---\npm-task: true\nid: a1\nprojectId: A\ntitle: a1\nstatus: done\ncompleted: "2026-01-05"\n---\n'
    )
    plugin.index.build()
    const source = customized()
    source.statuses = [
      { id: 'open', label: 'Open', color: '#111111', icon: '', complete: false },
      { id: 'closed', label: 'Closed', color: '#222222', icon: '', complete: true }
    ]
    const text = serializeSettings(source, '1.0.0')
    const before = structuredClone(settings)
    expect(await importSettingsText(plugin, text, yes)).toBe(false)
    expect(settings).toEqual(before)

    expect(await importSettingsText(plugin, text, { ...yes, ask: async () => ['closed'] })).toBe(true)
    expect(settings.statuses).toEqual(source.statuses)
    expect(vault.contentAt('A/_tasks/a1.md')).toMatch(/status: "?closed/)
    expect(vault.contentAt('A/_tasks/a1.md')).toMatch(/completed: "?2026-01-05/)
  })
})
