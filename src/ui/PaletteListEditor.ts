import { Notice } from 'obsidian'
import {
  type PriorityConfig,
  type StatusCategory,
  type StatusConfig,
  STATUS_CATEGORIES,
  setStatusCategory,
  statusCategory,
  t
} from '@dotpm/core'
import { IconButton, dressSelect, renderIconControl } from '@dotpm/ui'

/** On drop, moves the dragged item to this row's index. */
export function wireRowDragReorder<T>(row: HTMLElement, index: number, items: T[], onChanged: () => void): void {
  row.createSpan({ text: '⠿', cls: 'pm-settings-drag-handle' })
  row.draggable = true
  row.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData('text/plain', String(index))
    row.addClass('pm-settings-row--dragging')
  })
  row.addEventListener('dragend', () => {
    row.removeClass('pm-settings-row--dragging')
  })
  row.addEventListener('dragover', (e) => {
    e.preventDefault()
  })
  row.addEventListener('drop', (e) => {
    e.preventDefault()
    const fromIdx = parseInt(e.dataTransfer?.getData('text/plain') ?? '', 10)
    if (isNaN(fromIdx) || fromIdx === index) return
    const [moved] = items.splice(fromIdx, 1)
    items.splice(index, 0, moved)
    onChanged()
  })
}

export interface PaletteEntry {
  id: string
  label: string
  color: string
  icon: string
}

export function renderPaletteFields(parent: HTMLElement, item: PaletteEntry, onChanged: () => void): void {
  const iconCell = parent.createDiv('pm-settings-status-icon')
  renderIconControl({
    container: iconCell,
    value: item.icon,
    color: item.color,
    onChange: (icon) => {
      item.icon = icon
      onChanged()
    }
  })

  const label = parent.createEl('input', { type: 'text', value: item.label })
  label.addClass('pm-settings-status-label')
  label.addEventListener('change', () => {
    item.label = label.value
    onChanged()
  })

  const color = parent.createEl('input', { type: 'color', value: item.color })
  color.addEventListener('change', () => {
    item.color = color.value
    onChanged()
  })
}

const categoryLabels = (): Record<StatusCategory, string> => ({
  'not-started': t('statusCategory.notStarted'),
  'in-progress': t('statusCategory.inProgress'),
  done: t('statusCategory.done'),
  cancelled: t('statusCategory.cancelled')
})

export function renderStatusCategory(parent: HTMLElement, status: StatusConfig, onChanged: () => void): void {
  const select = parent.createEl('select', { cls: 'dropdown pm-settings-status-category' })
  select.setAttr('aria-label', t('statusCategory.label'))
  const labels = categoryLabels()
  for (const category of STATUS_CATEGORIES) select.createEl('option', { value: category, text: labels[category] })
  select.value = statusCategory(status)
  dressSelect(select)
  select.addEventListener('change', () => {
    const category = STATUS_CATEGORIES.find((known) => known === select.value)
    if (!category) return
    setStatusCategory(status, category)
    onChanged()
  })
}

interface PaletteListEditorOpts<T extends PaletteEntry> {
  items: T[]
  /** Called after every mutation, so the owner can persist. */
  onChanged: () => void
  /** Takes the entry off the list. Left to the owner, since tasks using the entry come first. */
  onRemove: (item: T) => void
  /** Notice shown when deleting would leave the list empty. */
  minOneMessage: string
  /** Extra per-row controls between the color picker and the delete button. */
  renderExtra?: (row: HTMLElement, item: T) => void
}

function renderPaletteListEditor<T extends PaletteEntry>(container: HTMLElement, opts: PaletteListEditorOpts<T>): void {
  const rerender = (): void => renderPaletteListEditor(container, opts)
  container.empty()
  opts.items.forEach((item, i) => {
    const row = container.createDiv('pm-settings-status-row')

    wireRowDragReorder(row, i, opts.items, () => {
      opts.onChanged()
      rerender()
    })

    renderPaletteFields(row, item, opts.onChanged)

    opts.renderExtra?.(row, item)

    new IconButton(row)
      .setIcon('x')
      .setTooltip(t('common.remove'))
      .onClick(() => {
        if (opts.items.length <= 1) {
          new Notice(opts.minOneMessage)
          return
        }
        opts.onRemove(item)
      })
  })
}

export interface StatusListEditorOpts {
  statuses: StatusConfig[]
  onChanged: () => void
  onRemove: (status: StatusConfig) => void
}

export function renderStatusListEditor(container: HTMLElement, opts: StatusListEditorOpts): void {
  renderPaletteListEditor<StatusConfig>(container, {
    items: opts.statuses,
    onChanged: opts.onChanged,
    onRemove: opts.onRemove,
    minOneMessage: t('settings.atLeastOneStatus'),
    renderExtra: (row, status) => renderStatusCategory(row, status, opts.onChanged)
  })
}

export interface PriorityListEditorOpts {
  priorities: PriorityConfig[]
  onChanged: () => void
  onRemove: (priority: PriorityConfig) => void
}

export function renderPriorityListEditor(container: HTMLElement, opts: PriorityListEditorOpts): void {
  renderPaletteListEditor<PriorityConfig>(container, {
    items: opts.priorities,
    onChanged: opts.onChanged,
    onRemove: opts.onRemove,
    minOneMessage: t('settings.atLeastOnePriority')
  })
}
