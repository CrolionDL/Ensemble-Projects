import { ButtonComponent, Modal, Notice, TFile } from 'obsidian'
import type PMPlugin from '#main'
import type { TaskRef } from '#store'
import { formatDateLong, t, Temporal } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'

/** Lists tasks of one project whose notes share an id, for the reader to say which note keeps it. */
export class IdConflictModal extends Modal {
  constructor(private plugin: PMPlugin) {
    super(plugin.app)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-review')
    this.setTitle(t('idConflict.title'))
    this.render()
  }

  private render(): void {
    const { contentEl, plugin } = this
    contentEl.empty()
    const clashes = plugin.index.findTaskIdClashes()
    if (!clashes.length) {
      contentEl.createDiv({ cls: 'pm-review-hint', text: t('idConflict.none') })
      return
    }
    contentEl.createDiv({ cls: 'pm-review-hint', text: t('idConflict.hint') })
    for (const refs of clashes) this.renderClash(refs)
  }

  private renderClash(refs: TaskRef[]): void {
    const { plugin } = this
    const [{ id, projectPath }] = refs
    const section = this.contentEl.createDiv('pm-review-section')
    const head = section.createDiv('pm-review-head')
    head.createSpan({ cls: 'pm-card-title', text: plugin.index.projectRef(projectPath ?? '')?.title ?? '' })
    head.createSpan({ cls: 'pm-card-note', text: t('idConflict.id', { id }) })
    const waiting = (plugin.index.dependentsMap().get(id) ?? []).length
    const copies = plugin.index.copiesOf(id).length
    section.createDiv({ cls: 'pm-review-hint', text: t('idConflict.uses', { waiting, copies }) })
    for (const ref of refs) {
      const row = section.createDiv('pm-conflict-row')
      const about = row.createDiv('pm-conflict-about')
      const link = about.createEl('button', { cls: 'pm-update-link', text: ref.title })
      link.addEventListener(
        'click',
        safeAsync(async () => {
          this.close()
          await plugin.openAsMarkdown(ref.path)
        })
      )
      about.createDiv({ cls: 'pm-card-note', text: ref.path })
      const file = plugin.app.vault.getAbstractFileByPath(ref.path)
      if (file instanceof TFile && file.stat.mtime) {
        const day = Temporal.Instant.fromEpochMilliseconds(file.stat.mtime)
          .toZonedDateTimeISO(Temporal.Now.timeZoneId())
          .toPlainDate()
        about.createDiv({
          cls: 'pm-card-note',
          text: t('idConflict.changed', { date: formatDateLong(day.toString()) })
        })
      }
      new ButtonComponent(row).setButtonText(t('idConflict.keep')).onClick(
        safeAsync(async () => {
          await plugin.store.renewTaskIds(refs.filter((other) => other !== ref).map(({ path }) => path))
          new Notice(t('idConflict.done', { title: ref.title }))
          this.render()
        })
      )
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
