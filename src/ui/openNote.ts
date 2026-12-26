import { Keymap, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'

/** Opens a record's note in the page's own tab, one step back from the page, or in a new one with the modifier held. */
export function openNoteHere(
  plugin: PMPlugin,
  path: string,
  event: MouseEvent,
  leaf: WorkspaceLeaf | undefined
): Promise<void> {
  return plugin.openAsMarkdown(path, Keymap.isModEvent(event) ? undefined : leaf)
}
