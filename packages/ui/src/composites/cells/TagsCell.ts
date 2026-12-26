import { renderTagChip } from '../tagChip'

export class TagsCell {
  el: HTMLTableCellElement

  constructor(parentRow: HTMLElement, tags: string[], colored: boolean) {
    this.el = parentRow.createEl('td', { cls: 'pm-table-cell' })
    if (!tags.length) return
    const list = this.el.createDiv('pm-table-tags')
    for (const tag of tags) renderTagChip(list, tag, colored).setTooltip(tag)
  }
}
