import { ButtonComponent, Modal, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type WeekSnapshot, deviationText, formatDateLong, percentText, t, tn, today, weekOf } from '@dotpm/core'
import { renderPlanState, safeAsync } from '@dotpm/ui'
import { type ProjectRef, saveSnapshots, snapshotRoot, takeSnapshot } from '#store'

/** Shows how the projects stand and, once confirmed, keeps exactly that as this week's snapshot. */
export class SnapshotModal extends Modal {
  private saving = false

  constructor(
    private plugin: PMPlugin,
    private roots: ProjectRef[]
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    const { index, updateDraft } = this.plugin
    const now = today().toString()
    const taken = this.roots.map((root) => takeSnapshot(index, root, now))

    this.modalEl.addClass('pm-modal', 'pm-baseline-modal', 'pm-snapshot-modal')
    this.setTitle(this.roots.length === 1 ? `${t('snapshot.title')} · ${this.roots[0].title}` : t('snapshot.title'))
    this.contentEl.createDiv({ cls: 'pm-baseline-intro', text: t('snapshot.intro', { date: formatDateLong(now) }) })

    const scroll = this.contentEl.createDiv('pm-review-scroll')
    const table = scroll.createEl('table', { cls: 'pm-review-table pm-snapshot-table' })
    const head = table.createEl('thead').createEl('tr')
    for (const key of ['common.project', 'plan.actual', 'plan.expected', 'plan.deviation', 'plan.state'] as const) {
      head.createEl('th', { text: t(key) })
    }
    const body = table.createEl('tbody')
    for (const { projects } of taken) {
      for (const project of projects) {
        const row = body.createEl('tr')
        const { actual, expected, deviation } = project
        const depth = depthOf(project.id, projects)
        const name = row.createEl('td', { text: project.title })
        name.style.setProperty('--pm-snapshot-depth', String(depth))
        row.createEl('td', { text: actual === null ? '—' : percentText(actual) })
        row.createEl('td', { text: expected === null || deviation === null ? '—' : percentText(expected) })
        row.createEl('td', { text: deviation === null ? '—' : deviationText(deviation, project) })
        renderPlanState(row.createEl('td'), project.state)
      }
    }

    const latest = this.roots
      .flatMap((root) => index.snapshotsOf(root))
      .map((snapshot) => snapshot.date)
      .filter((date) => weekOf(date) === weekOf(now))
      .sort()
      .at(-1)
    if (latest) {
      this.contentEl.createDiv({
        cls: 'pm-baseline-intro',
        text: t('snapshot.again', { date: formatDateLong(latest) })
      })
    }
    if (updateDraft.count) {
      this.contentEl.createDiv({ cls: 'pm-plan-warning', text: tn('snapshot.pending', updateDraft.count) })
    }

    const field = this.contentEl.createEl('label', { cls: 'pm-baseline-reason' })
    field.createSpan({ cls: 'pm-prop-label', text: t('snapshot.note') })
    const note = field.createEl('textarea', { cls: 'pm-input', attr: { rows: '2' } })

    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    const confirm = new ButtonComponent(buttons)
      .setButtonText(t('snapshot.save'))
      .setCta()
      .onClick(safeAsync(() => this.save(taken, note.value, confirm)))
    confirm.buttonEl.focus()
  }

  private async save(taken: WeekSnapshot[], note: string, confirm: ButtonComponent): Promise<void> {
    if (this.saving) return
    this.saving = true
    confirm.setDisabled(true)
    try {
      await saveSnapshots(this.plugin, taken, note)
    } catch (e) {
      new Notice(e instanceof Error ? e.message : String(e))
      this.saving = false
      confirm.setDisabled(false)
      return
    }
    new Notice(t('snapshot.saved'))
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** How far down a project sits in the snapshot. */
export function depthOf(id: string, projects: WeekSnapshot['projects']): number {
  const above = new Map(projects.map((project) => [project.id, project.parentId]))
  let depth = 0
  for (let at = above.get(id); at && depth < projects.length; at = above.get(at)) depth++
  return depth
}

/** For the project at the top of the one at `projectPath`, or for every project there is. */
export function openSnapshot(plugin: PMPlugin, projectPath?: string): void {
  const { index } = plugin
  const ref = projectPath ? index.projectRef(projectPath) : null
  const roots = ref ? [snapshotRoot(index, ref)] : index.rootRefs()
  if (!roots.length) {
    new Notice(t('snapshot.noProjects'))
    return
  }
  new SnapshotModal(plugin, roots).open()
}
