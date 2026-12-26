import {
  ButtonComponent,
  ExtraButtonComponent,
  getIconIds,
  getLanguage,
  Notice,
  parseYaml,
  Platform,
  setIcon,
  setTooltip,
  stringifyYaml
} from 'obsidian'
import { setLocale, setYamlCodec } from '@dotpm/core'
import { setPlatform } from '@dotpm/ui'
import { PluginMenu } from '#ui/PluginMenu'

/** Hands the core and ui packages Obsidian's own YAML, language, icons, components and menus. */
export function installObsidianPlatform(): void {
  setYamlCodec({ parse: parseYaml, stringify: stringifyYaml })
  setLocale(getLanguage())
  setPlatform({
    setIcon,
    setTooltip,
    iconIds: getIconIds,
    isPhone: () => Platform.isPhone,
    createButton: (parent) => new ButtonComponent(parent),
    createExtraButton: (parent) => new ExtraButtonComponent(parent),
    createMenu: () => new PluginMenu(),
    showNotice: (message) => {
      new Notice(message)
    },
    activeWindow: () => activeWindow,
    activeDocument: () => activeDocument
  })
}
