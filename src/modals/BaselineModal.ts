import { ButtonComponent, Modal, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { formatDateLong, t, tn, today } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { type ProjectRef, setBaseline } from '#store'

const MAX_NAMED = 5

/** Sets a project's first baseline or a new one, after showing which projects it covers. */
export class BaselineModal extends Modal {
  private saving = false

  constructor(
    private plugin: PMPlugin,
    private ref: ProjectRef
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    const { index } = this.plugin
    const { ref } = this
    const covered = [ref, ...index.descendantRefs(ref.path, index.isArchived(ref.path))]
    const again = covered.some((project) => index.currentBaseline(project))
    const undated = covered.flatMap((project) => index.undatedOf(project))

    this.modalEl.addClass('pm-modal', 'pm-baseline-modal')
    this.setTitle(`${t(again ? 'plan.resetBaseline' : 'plan.setBaseline')} · ${ref.title}`)
    const intro = covered.length > 1 ? 'plan.dialogIntroSub' : 'plan.dialogIntro'
    const text = t(intro, { date: formatDateLong(today().toString()) })
    this.contentEl.createDiv({ cls: 'pm-baseline-intro', text })

    const list = this.contentEl.createDiv('pm-baseline-projects')
    for (const project of covered) {
      const row = list.createDiv('pm-baseline-project')
      row.createSpan({ cls: 'pm-attention-dot' }).style.setProperty('--pm-glyph-color', project.color)
      row.createSpan({ cls: 'pm-baseline-name', text: project.title })
      const current = index.currentBaseline(project)
      row.createSpan({
        cls: 'pm-card-note',
        text: current ? `v${current.version} → v${current.version + 1}` : t('plan.firstVersion')
      })
    }
    if (undated.length) {
      const names = undated.slice(0, MAX_NAMED).map((task) => task.title)
      if (undated.length > MAX_NAMED) names.push(t('panel.more', { count: undated.length - MAX_NAMED }))
      const note = this.contentEl.createDiv('pm-plan-note')
      note.createDiv({ cls: 'pm-plan-note-title', text: tn('plan.undatedBefore', undated.length) })
      note.createDiv({ cls: 'pm-overview-muted', text: names.join(' · ') })
    }

    const field = this.contentEl.createEl('label', { cls: 'pm-baseline-reason' })
    field.createSpan({ cls: 'pm-prop-label', text: t(again ? 'plan.reasonNeeded' : 'plan.reasonOptional') })
    const reason = field.createEl('textarea', { cls: 'pm-input', attr: { rows: '2' } })
    reason.placeholder = again ? t('plan.reasonPlaceholder') : ''

    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    const confirm = new ButtonComponent(buttons)
      .setButtonText(t(again ? 'plan.resetBaseline' : 'plan.setBaseline'))
      .setCta()
      .setDisabled(again)
      .onClick(safeAsync(() => this.save(reason.value, confirm)))
    reason.addEventListener('input', () => confirm.setDisabled(again && !reason.value.trim()))
    reason.focus()
  }

  private async save(reason: string, confirm: ButtonComponent): Promise<void> {
    if (this.saving) return
    this.saving = true
    confirm.setDisabled(true)
    try {
      await setBaseline(this.plugin, this.ref.path, { reason })
    } catch (e) {
      // Nothing was kept, so the dialog stays with what was typed.
      new Notice(e instanceof Error ? e.message : String(e))
      this.saving = false
      confirm.setDisabled(false)
      return
    }
    new Notice(t('plan.baselineSet'))
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

export function openBaseline(plugin: PMPlugin, projectPath: string): void {
  const ref = plugin.index.projectRef(projectPath)
  if (ref) new BaselineModal(plugin, ref).open()
}
