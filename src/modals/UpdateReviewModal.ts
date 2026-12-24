import { type App, ButtonComponent, Modal } from 'obsidian'
import { t, tn } from '@dotpm/core'
import { type DraftChange, fieldLabel } from '../update/evaluate'
import type { SideEffect, UpdatePlan, UpdateResult } from '../update/save'

interface ListedChange {
  projectTitle: string
  taskTitle: string
  field: DraftChange['field'] | SideEffect['field']
  fromText: string
  toText: string
  note?: string
}

function renderChanges(parent: HTMLElement, title: string, hint: string, changes: ListedChange[], cls = ''): void {
  if (!changes.length) return
  const section = parent.createDiv(`pm-review-section ${cls}`.trim())
  const head = section.createDiv('pm-review-head')
  head.createSpan({ cls: 'pm-card-title', text: title })
  head.createSpan({ cls: 'pm-card-note', text: tn('update.changes', changes.length) })
  if (hint) section.createDiv({ cls: 'pm-review-hint', text: hint })
  const table = section.createDiv('pm-review-scroll').createEl('table', { cls: 'pm-review-table' })
  const header = table.createEl('thead').createEl('tr')
  const labels = [t('columns.project'), t('columns.task'), t('update.field'), t('update.from'), t('update.to')]
  for (const text of labels) header.createEl('th', { text })
  const body = table.createEl('tbody')
  for (const change of changes) {
    const row = body.createEl('tr')
    row.createEl('td', { text: change.projectTitle })
    const task = row.createEl('td', { text: change.taskTitle })
    if (change.note) task.createDiv({ cls: 'pm-review-note', text: change.note })
    row.createEl('td', { text: fieldLabel(change.field) })
    row.createEl('td', { cls: 'pm-review-from', text: change.fromText })
    row.createEl('td', { cls: 'pm-review-to', text: change.toText })
  }
}

const sideRows = (side: SideEffect[]): ListedChange[] =>
  side.map((effect) => ({ ...effect, note: effect.overrides ? t('update.overrides') : undefined }))

class UpdateReviewModal extends Modal {
  private confirmed = false

  constructor(
    app: App,
    private plan: UpdatePlan,
    private changedSince: boolean,
    private resolve: (ok: boolean) => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { changes, blocked, side } = this.plan
    this.modalEl.addClass('pm-modal', 'pm-review')
    this.setTitle(t('update.reviewTitle'))
    if (this.changedSince) this.contentEl.createDiv({ cls: 'pm-review-alert', text: t('update.changedSince') })
    renderChanges(this.contentEl, t('update.yours'), '', changes)
    renderChanges(this.contentEl, t('update.side'), t('update.sideHint'), sideRows(side))
    renderChanges(
      this.contentEl,
      t('update.blocked'),
      t('update.blockedHint'),
      blocked.map((change) => ({ ...change, note: change.issue?.text })),
      'pm-review-section--blocked'
    )
    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    if (!changes.length) return
    new ButtonComponent(buttons)
      .setButtonText(tn('update.write', changes.length))
      .setCta()
      .onClick(() => {
        this.confirmed = true
        this.close()
      })
  }

  onClose(): void {
    this.contentEl.empty()
    this.resolve(this.confirmed)
  }
}

/** Shows everything a save would write. `changedSince` says the list isn't the one confirmed before. */
export function reviewUpdate(app: App, plan: UpdatePlan, changedSince: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    new UpdateReviewModal(app, plan, changedSince, resolve).open()
  })
}

/** Opened when a save didn't go as the list said: what was written, what wasn't, and why. */
export class UpdateResultModal extends Modal {
  constructor(
    app: App,
    private result: UpdateResult
  ) {
    super(app)
  }

  onOpen(): void {
    const { saved, failed, side } = this.result
    this.modalEl.addClass('pm-modal', 'pm-review')
    this.setTitle(t(failed.length ? 'update.partTitle' : 'update.sideTitle'))
    renderChanges(
      this.contentEl,
      t('update.failed'),
      t('update.failedHint'),
      failed.map(({ change, reason }) => ({ ...change, note: reason })),
      'pm-review-section--blocked'
    )
    renderChanges(this.contentEl, t('update.saved'), '', saved)
    renderChanges(this.contentEl, t('update.sideDone'), '', sideRows(side))
    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons)
      .setButtonText(t('common.close'))
      .setCta()
      .onClick(() => this.close())
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
