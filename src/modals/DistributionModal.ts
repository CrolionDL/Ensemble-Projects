import { ButtonComponent, Modal, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type Project, type Task, formatDateLong, getPriorityConfig, t, tn } from '@dotpm/core'
import { Checkbox, safeAsync } from '@dotpm/ui'
import { type CopyUpdate, type FollowReport, SHARED_FIELDS, applyCopyUpdate, copyUpdates } from '#store'

const LABELS = {
  title: 'projectEdit.name',
  description: 'common.description',
  type: 'taskForm.type',
  priority: 'taskForm.priority',
  start: 'taskForm.start',
  due: 'taskForm.due'
} as const

/** What became of the tasks handed down after an edit, one line for each thing worth knowing. */
export function followText({ updated, kept, refused, failed }: FollowReport): string {
  const names = (titles: string[]): string => [...new Set(titles)].join(t('milestone.separator'))
  return [
    updated ? tn('distribution.followed', updated) : '',
    kept ? tn('distribution.kept', kept) : '',
    refused.length ? t('distribution.nameTaken', { names: names(refused) }) : '',
    failed.length ? t('distribution.followFailed', { names: names(failed) }) : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/** Shows what each task handed down from `source` would change to, and changes the ones picked. */
export async function openDistributionSync(plugin: PMPlugin, source: Task): Promise<void> {
  const { store, index } = plugin
  new DistributionModal(plugin, source, await copyUpdates({ store, index }, source)).open()
}

class DistributionModal extends Modal {
  private readonly picked: Set<CopyUpdate>
  private saving = false

  constructor(
    private plugin: PMPlugin,
    private source: Task,
    private updates: CopyUpdate[]
  ) {
    super(plugin.app)
    this.picked = new Set(updates.filter(({ changes }) => Object.keys(changes).length))
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-baseline-modal')
    this.setTitle(t('distribution.syncTitle'))
    this.contentEl.createDiv({
      cls: 'pm-baseline-intro',
      text: t('distribution.syncIntro', { title: this.source.title })
    })
    const confirm = { button: null as ButtonComponent | null }
    const refresh = (): void => {
      confirm.button?.setButtonText(tn('distribution.apply', this.picked.size)).setDisabled(!this.picked.size)
    }

    const list = this.contentEl.createDiv('pm-baseline-projects')
    for (const update of this.updates) {
      const { project, copy, changes } = update
      const changed = SHARED_FIELDS.filter((field) => changes[field] !== undefined)
      const row = list.createDiv('pm-copy-update')
      const head = row.createEl('label', { cls: 'pm-baseline-project' })
      if (changed.length) {
        new Checkbox(head).setChecked(true).onChange((on) => {
          if (on) this.picked.add(update)
          else this.picked.delete(update)
          refresh()
        })
      }
      head.createSpan({ cls: 'pm-attention-dot' }).style.setProperty('--pm-glyph-color', project.color)
      head.createSpan({ cls: 'pm-baseline-name', text: `${project.title} · ${copy.title}` })
      if (!changed.length) head.createSpan({ cls: 'pm-card-note', text: t('distribution.same') })
      for (const field of changed) {
        const line = row.createDiv('pm-copy-change')
        line.createSpan({ cls: 'pm-overview-muted', text: t(LABELS[field]) })
        line.createSpan({
          text:
            field === 'description'
              ? t('distribution.rewritten')
              : `${this.shown(project, field, copy[field])} → ${this.shown(project, field, changes[field] ?? '')}`
        })
      }
    }

    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    confirm.button = new ButtonComponent(buttons).setCta().onClick(safeAsync(() => this.apply()))
    refresh()
  }

  onClose(): void {
    this.contentEl.empty()
  }

  private shown(project: Project, field: (typeof SHARED_FIELDS)[number], value: string): string {
    if (!value) return t('distribution.empty')
    if (field === 'start' || field === 'due') return formatDateLong(value)
    if (field === 'type') return t(value === 'milestone' ? 'taskForm.typeMilestone' : 'taskForm.typeTask')
    if (field === 'priority') {
      return getPriorityConfig(this.plugin.store.configFor(project).priorities, value)?.label ?? value
    }
    return value
  }

  private async apply(): Promise<void> {
    if (this.saving) return
    this.saving = true
    const refused: string[] = []
    let done = 0
    for (const update of this.picked) {
      if (await applyCopyUpdate(this.plugin.store, update)) done++
      else refused.push(update.project.title)
    }
    this.close()
    if (done) new Notice(tn('distribution.updated', done))
    if (refused.length) new Notice(t('distribution.refused', { names: refused.join(t('milestone.separator')) }))
  }
}
