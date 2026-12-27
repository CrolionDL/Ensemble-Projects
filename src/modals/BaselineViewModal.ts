import { ButtonComponent, ExtraButtonComponent, Modal, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { BaselineRef, ProjectRef } from '#store'
import { formatDateLong, t } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { openBaseline } from './BaselineModal'
import { byId, changeText, compareTasks, renderTaskName } from './baselineChanges'

/** A baseline as it was agreed, with the versions before and after a step away. */
class BaselineViewModal extends Modal {
  private versions: BaselineRef[]
  private at: number

  constructor(
    private plugin: PMPlugin,
    private ref: ProjectRef,
    version: number,
    private leaf: WorkspaceLeaf | undefined
  ) {
    super(plugin.app)
    this.versions = plugin.index.baselinesOf(ref)
    this.at = this.versions.findIndex((baseline) => baseline.version === version)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-week-modal')
    this.scope.register([], 'ArrowLeft', () => this.step(-1))
    this.scope.register([], 'ArrowRight', () => this.step(1))
    this.render()
  }

  onClose(): void {
    this.contentEl.empty()
  }

  private step(by: number): false {
    if (this.versions[this.at + by]) {
      this.at += by
      this.render()
    }
    return false
  }

  private render(): void {
    const { contentEl } = this
    const baseline = this.versions.at(this.at)
    contentEl.empty()
    if (!baseline) return
    this.setTitle(`${t('plan.heading')} · ${this.ref.title}`)

    const nav = contentEl.createDiv('pm-week-nav')
    const arrow = (icon: string, tip: string, by: number): void => {
      const button = new ExtraButtonComponent(nav).setIcon(icon).setTooltip(tip)
      button.setDisabled(!this.versions[this.at + by])
      button.onClick(() => this.step(by))
    }
    arrow('chevron-left', t('baseline.earlier'), -1)
    nav.createSpan({ cls: 'pm-week-date', text: `v${baseline.version} · ${formatDateLong(baseline.date)}` })
    arrow('chevron-right', t('baseline.later'), 1)
    const last = this.at === this.versions.length - 1
    nav.createSpan({ cls: 'pm-card-note', text: t(last ? 'baseline.inForce' : 'baseline.replaced') })

    const before = this.at > 0 ? byId(this.versions[this.at - 1].tasks) : null
    const changes = before && compareTasks(baseline.tasks, before)
    const dropped = changes?.dropped ?? []
    const card = contentEl.createDiv('pm-week-summary')
    const reason = baseline.reason || (baseline.version === 1 ? t('plan.firstBaseline') : '—')
    card.createDiv({ text: `${t('plan.reason')}: ${reason}` })
    if (changes) {
      const { moved, added } = changes
      card.createDiv({
        cls: 'pm-card-note',
        text: t('baseline.changes', { moved: String(moved), added: String(added), dropped: String(dropped.length) })
      })
    }

    const scroll = contentEl.createDiv('pm-review-scroll pm-baseline-scroll')
    const table = scroll.createEl('table', { cls: 'pm-review-table pm-baseline-view' })
    const head = table.createEl('thead').createEl('tr')
    const columns = [t('plan.task'), t('plan.start'), t('plan.finish')]
    if (before) columns.push(t('baseline.sincePrevious'))
    for (const text of [...columns, t('baseline.now')]) head.createEl('th', { text })
    const body = table.createEl('tbody')
    for (const task of baseline.tasks) {
      const row = body.createEl('tr')
      renderTaskName(row.createEl('td'), task)
      row.createEl('td', { text: formatDateLong(task.start) || '—' })
      row.createEl('td', { text: formatDateLong(task.due) || '—' })
      if (before) row.createEl('td', { text: changeText(task, before) })
      const now = this.plugin.index.task(task.id)
      row.createEl('td', { text: now ? formatDateLong(now.due) || '—' : t('baseline.gone') })
    }
    if (dropped.length) {
      contentEl.createDiv({
        cls: 'pm-modal-hint',
        text: t('baseline.dropped', { names: dropped.map((task) => task.title).join(t('report.auto.nameSeparator')) })
      })
    }

    const foot = contentEl.createDiv('pm-week-foot')
    foot.createSpan({ cls: 'pm-card-note', text: t('baseline.hint') })
    new ButtonComponent(foot).setButtonText(t('plan.resetBaseline')).onClick(() => {
      this.close()
      openBaseline(this.plugin, this.ref.path)
    })
    new ButtonComponent(foot).setButtonText(t('snapshot.openNote')).onClick(
      safeAsync(async () => {
        this.close()
        await this.plugin.openAsMarkdown(baseline.path, this.leaf)
      })
    )
  }
}

export function openBaselineView(plugin: PMPlugin, ref: ProjectRef, version: number, leaf?: WorkspaceLeaf): void {
  new BaselineViewModal(plugin, ref, version, leaf).open()
}
