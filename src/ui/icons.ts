import { addIcon } from 'obsidian'

export const MILESTONE_ICON = 'pm-milestone'
export const KEY_MILESTONE_ICON = 'pm-key-milestone'

/** The marks milestones have on every page, for lists and menus. Drawn on 100 by 100. */
export function registerIcons(): void {
  addIcon(MILESTONE_ICON, '<path d="M50 14 86 50 50 86 14 50Z" fill="currentColor" stroke="none"/>')
  addIcon(
    KEY_MILESTONE_ICON,
    '<path d="M50 24 76 50 50 76 24 50Z" fill="currentColor" stroke="none"/>' +
      '<path d="M50 6 94 50 50 94 6 50Z" fill="none" stroke="currentColor" stroke-width="8"/>'
  )
}
