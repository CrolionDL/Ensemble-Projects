import { type App, ButtonComponent, Modal, Notice, Platform, Setting } from 'obsidian'
import { setDateFormat, t, today } from '@dotpm/core'
import type PMPlugin from '#main'
import { applyUiScale } from '#ui/uiScale'
import {
  type PaletteEdit,
  type PaletteKey,
  type PaletteOption,
  type ReplacementFlow,
  replaceBeforeRemoving
} from '../components/OptionReplacement'
import {
  type TransferChange,
  type TransferValues,
  parseTransfer,
  serializeSettings,
  transferChanges
} from '../components/SettingsTransfer'
import { askReplacements } from './ReplaceOptionModal'

/** Saves the settings as a file: a download on desktop, a file in the vault where there are none. */
export async function exportSettings(plugin: PMPlugin): Promise<void> {
  const content = serializeSettings(plugin.settings, plugin.manifest.version)
  const name = `ensemble-projects-settings-${today().toString()}`
  if (!Platform.isDesktopApp) {
    const { adapter } = plugin.app.vault
    let path = `${name}.json`
    for (let n = 1; await adapter.exists(path); n++) path = `${name} ${n}.json`
    await adapter.write(path, content)
    new Notice(t('transfer.savedInVault', { path }))
    return
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = activeDocument.body.createEl('a', { attr: { href: url, download: `${name}.json` } })
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = activeDocument.body.createEl('input', {
      type: 'file',
      cls: 'pm-hidden',
      attr: { accept: '.json,application/json' }
    })
    const finish = (file: File | null): void => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    input.click()
  })
}

export async function importSettings(plugin: PMPlugin): Promise<boolean> {
  const file = await pickFile()
  if (!file) return false
  return importSettingsText(plugin, await file.text(), {
    confirm: (changes) => confirmImport(plugin.app, file.name, changes),
    ask: (groups) => askReplacements(plugin.app, groups)
  })
}

export interface ImportPrompts {
  confirm: (changes: TransferChange[]) => Promise<boolean>
  ask: ReplacementFlow['ask']
}

/** True once the settings changed. Until everything is confirmed, nothing has. */
export async function importSettingsText(plugin: PMPlugin, content: string, prompts: ImportPrompts): Promise<boolean> {
  const parsed = parseTransfer(content)
  if (parsed.error !== undefined) {
    new Notice(t('transfer.refused', { reason: parsed.error }), 0)
    return false
  }
  const { values } = parsed
  const changes = transferChanges(plugin.settings, values)
  if (!changes.length) {
    new Notice(t('transfer.same'))
    return false
  }
  if (!(await prompts.confirm(changes))) return false

  const edits: PaletteEdit[] = (['statuses', 'priorities'] as const).flatMap((key) => {
    const after = values[key]
    return after ? [{ key, path: null, before: [...plugin.settings[key]], after }] : []
  })
  const cleared = await replaceBeforeRemoving(plugin, edits, {
    ask: prompts.ask,
    stage: async (key: PaletteKey, options) => {
      const live: PaletteOption[] = plugin.settings[key]
      live.push(...options.filter((option) => !live.some((entry) => entry.id === option.id)))
      await plugin.saveSettings()
    }
  })
  if (!cleared) return false
  await applyImport(plugin, values, changes)
  new Notice(t('transfer.done'))
  return true
}

async function applyImport(plugin: PMPlugin, values: TransferValues, changes: TransferChange[]): Promise<void> {
  const changed = new Set(changes.map((change) => change.key))
  const previous = { ...plugin.settings }
  Object.assign(plugin.settings, structuredClone(values))
  if (changed.has('autoArchiveDays')) plugin.settings.lastAutoArchiveDate = ''
  try {
    await plugin.saveSettings()
  } catch (e) {
    Object.assign(plugin.settings, previous)
    throw e
  }
  setDateFormat(plugin.settings.dateFormat)
  applyUiScale(plugin.app, plugin.settings.uiScale)
  if (changed.has('excludedFolders')) plugin.index.build()
  if (changed.has('autoArchiveDays')) await plugin.autoArchiver.check()
  plugin.refreshViews()
}

class SettingsImportModal extends Modal {
  private confirmed = false

  constructor(
    app: App,
    private fileName: string,
    private changes: TransferChange[],
    private resolve: (ok: boolean) => void
  ) {
    super(app)
  }

  onOpen(): void {
    this.setTitle(t('transfer.confirmTitle'))
    this.contentEl.createEl('p', { text: t('transfer.confirmBody', { file: this.fileName }) })
    for (const { label, from, to } of this.changes) {
      const setting = new Setting(this.contentEl).setName(label)
      setting.controlEl.createSpan({ text: from === to ? t('transfer.edited') : `${from} → ${to}` })
    }
    const buttons = this.contentEl.createDiv('modal-button-container')
    new ButtonComponent(buttons)
      .setButtonText(t('transfer.confirm'))
      .setCta()
      .onClick(() => {
        this.confirmed = true
        this.close()
      })
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
  }

  onClose(): void {
    this.contentEl.empty()
    this.resolve(this.confirmed)
  }
}

function confirmImport(app: App, fileName: string, changes: TransferChange[]): Promise<boolean> {
  return new Promise((resolve) => {
    new SettingsImportModal(app, fileName, changes, resolve).open()
  })
}
