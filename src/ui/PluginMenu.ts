import { Menu } from 'obsidian'

/**
 * Has a menu drawn in the page, dressed as the plugin's popovers. Left alone, Obsidian hands
 * it to the system on macOS, where it takes none of the theme.
 */
export function dressMenu(menu: Menu): void {
  menu.setUseNativeMenu(false)
  // The element is there on every version, but not in the typings.
  ;(menu as unknown as { dom?: HTMLElement }).dom?.addClass('pm-menu')
}

/** What every menu the plugin opens is made with. */
export class PluginMenu extends Menu {
  constructor() {
    super()
    dressMenu(this)
  }
}
