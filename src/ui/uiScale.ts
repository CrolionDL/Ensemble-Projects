import type { App } from 'obsidian'
import { setUiScale } from '@dotpm/ui'

/** Percentages the interface size setting offers. */
export const UI_SCALES = [80, 90, 100, 110, 120, 130, 140, 150, 160]

const PROPERTY = '--pm-scale'

/** The documents the plugin can be drawn in: the main window's and every pop-out's. */
function documents(app: App): Set<Document> {
  const docs = new Set([activeDocument])
  // Plugins load before the panes exist; there is only the main window to size until then.
  if (!app.workspace.layoutReady) return docs
  app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument))
  return docs
}

/** Sizes the plugin's own pages, dialogs, popovers and settings. The rest of Obsidian is left alone. */
export function applyUiScale(app: App, percent: number): void {
  const scale = UI_SCALES.includes(percent) ? percent / 100 : 1
  setUiScale(scale)
  for (const doc of documents(app)) doc.body.style.setProperty(PROPERTY, String(scale))
}

export function clearUiScale(app: App): void {
  setUiScale(1)
  for (const doc of documents(app)) doc.body.style.removeProperty(PROPERTY)
}

/** The next size up or down, or the same one at either end. */
export function stepUiScale(percent: number, direction: 1 | -1): number {
  const at = UI_SCALES.indexOf(percent)
  return UI_SCALES[Math.max(0, Math.min(UI_SCALES.length - 1, (at < 0 ? UI_SCALES.indexOf(100) : at) + direction))]
}
