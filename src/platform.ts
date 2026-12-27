import {
  type App,
  ButtonComponent,
  ExtraButtonComponent,
  getIconIds,
  getLanguage,
  Notice,
  parseYaml,
  Platform,
  Scope,
  setIcon,
  setTooltip,
  stringifyYaml
} from 'obsidian'
import { setLocale, setYamlCodec } from '@dotpm/core'
import { setPlatform } from '@dotpm/ui'
import { PluginMenu } from '#ui/PluginMenu'

/** Hands the core and ui packages Obsidian's own YAML, language, icons, components and menus. */
export function installObsidianPlatform(app: App): void {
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
    // An open modal has its own scope, which would close it along with the popover in it.
    holdEscape: (onEscape) => {
      const scope = new Scope(app.scope)
      scope.register([], 'Escape', () => {
        onEscape()
        return false
      })
      app.keymap.pushScope(scope)
      return () => app.keymap.popScope(scope)
    },
    activeWindow: () => activeWindow,
    activeDocument: () => activeDocument
  })
}
