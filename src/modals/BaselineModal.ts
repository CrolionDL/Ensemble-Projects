import { ButtonComponent, Modal, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type BaselineTask, daysBetween, formatDateLong, t, tn, today } from '@dotpm/core'
import { Checkbox, safeAsync } from '@dotpm/ui'
import {
  type BaselineDraft,
  type ProjectRef,
  BaselineChangedError,
  draftBaselines,
  draftSignature,
  setBaseline
} from '#store'
import { byId, changeText, compareTasks, movedBy, renderTaskName, spanOfTasks } from './baselineChanges'

const MAX_NAMED = 5

/** Sets a project's first baseline or a new one, after showing what it records and how that differs from the last. */
export class BaselineModal extends Modal {
  private saving = false
  private onlyChanged = false

  constructor(
    private plugin: PMPlugin,
    private ref: ProjectRef
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-baseline-modal')
    void this.fill()
  }

  /** `typed` and `shown` are given when it is filled again because the dates moved meanwhile. */
  private async fill(typed = '', shown?: BaselineDraft[]): Promise<void> {
    let drafts: BaselineDraft[]
    try {
      drafts = await draftBaselines(this.plugin, this.ref.path)
    } catch (e) {
      new Notice(e instanceof Error ? e.message : String(e))
      this.close()
      return
    }
    const { index } = this.plugin
    this.contentEl.empty()
    if (shown) this.renderChangedSince(shown, drafts)
    const again = drafts.some(({ current }) => current)
    const undated = drafts.flatMap(({ ref }) => index.undatedOf(ref))
    const action = t(again ? 'plan.resetBaseline' : 'plan.setBaseline')

    this.setTitle(`${action} · ${this.ref.title}`)
    this.contentEl.createDiv({
      cls: 'pm-baseline-intro',
      text: t(again ? 'baseline.whenAgain' : 'baseline.whenFirst')
    })
    this.renderSummary(this.contentEl, drafts)
    this.renderTasks(this.contentEl, drafts)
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
    reason.value = typed

    const buttons = this.contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    const confirm = new ButtonComponent(buttons)
      .setButtonText(action)
      .setCta()
      .setDisabled(again && !typed.trim())
      .onClick(safeAsync(() => this.save(reason.value, confirm, drafts)))
    reason.addEventListener('input', () => confirm.setDisabled(again && !reason.value.trim()))
    reason.focus()
  }

  /** What moved while the dialog was open, by name, above the list that has it already. */
  private renderChangedSince(shown: BaselineDraft[], drafts: BaselineDraft[]): void {
    const alert = this.contentEl.createDiv({ cls: 'pm-review-alert', text: t('baseline.changedSince') })
    const before = byId(shown.flatMap((draft) => draft.tasks))
    const tasks = drafts.flatMap((draft) => draft.tasks)
    const now = new Set(tasks.map(({ id }) => id))
    const range = (task: BaselineTask | undefined): string =>
      task ? [task.start, task.due].map((date) => formatDateLong(date) || '—').join(' – ') : '—'
    const changed = [
      ...tasks
        .filter((task) => range(before.get(task.id)) !== range(task))
        .map((task) => ({ title: task.title, from: range(before.get(task.id)), to: range(task) })),
      ...[...before.values()]
        .filter(({ id }) => !now.has(id))
        .map((task) => ({ title: task.title, from: range(task), to: t('baseline.removed') }))
    ]
    for (const entry of changed.slice(0, MAX_NAMED)) alert.createDiv({ text: t('baseline.changedTask', entry) })
    if (changed.length > MAX_NAMED) alert.createDiv({ text: t('panel.more', { count: changed.length - MAX_NAMED }) })
  }

  /** The baseline in force and the one about to be, side by side: when each is from and what each covers. */
  private renderSummary(parent: HTMLElement, drafts: BaselineDraft[]): void {
    const now = today().toString()
    const [{ current, version }] = drafts
    const card = parent.createDiv('pm-week-summary pm-baseline-summary')
    const lines = card.createDiv('pm-baseline-versions')
    if (current) {
      const age = current.date ? daysBetween(current.date, now) : 0
      const ago = age > 0 ? tn('baseline.daysAgo', age) : t('baseline.today')
      const line = lines.createDiv()
      const date = formatDateLong(current.date)
      line.createSpan({ text: t('baseline.latest', { version: String(current.version), date, ago }) })
      const why = current.reason || (current.version === 1 ? t('plan.firstBaseline') : '')
      if (why) line.createSpan({ cls: 'pm-card-note', text: `${t('plan.reason')}: ${why}` })
    } else lines.createDiv({ text: t('baseline.none') })
    lines.createDiv({ text: t('baseline.next', { version: String(version), date: formatDateLong(now) }) })

    const tasks = drafts.flatMap((draft) => draft.tasks)
    const earlier = drafts.flatMap((draft) => draft.current?.tasks ?? [])
    const span = spanOfTasks(tasks)
    const then = spanOfTasks(earlier)
    const range = ({ start, finish }: typeof span): string =>
      finish ? `${formatDateLong(start)} – ${formatDateLong(finish)}` : '—'
    const figures = card.createDiv('pm-week-figures')
    const figure = (label: string, value: string, note = ''): void => {
      const cell = figures.createDiv('pm-week-figure')
      cell.createDiv({ cls: 'pm-week-figure-label', text: label })
      cell.createDiv({ cls: 'pm-week-figure-value', text: value })
      cell.createDiv({ cls: 'pm-week-figure-note', text: note })
    }
    const was = (value: string): string => (earlier.length ? `${t('baseline.before')}: ${value}` : '')
    figure(t('baseline.span'), range(span), was(range(then)))
    figure(t('baseline.taskCount'), String(tasks.length), was(String(earlier.length)))
    if (!earlier.length) return
    const { moved, added, dropped } = compareTasks(tasks, byId(earlier))
    const same = !moved && !added && !dropped.length
    const off = span.finish && then.finish ? daysBetween(then.finish, span.finish) : 0
    figure(
      t('baseline.gap'),
      off > 0
        ? tn('baseline.finishLater', off)
        : off < 0
          ? tn('baseline.finishEarlier', -off)
          : t('baseline.finishSame'),
      same
        ? t('baseline.sameHint')
        : t('baseline.counts', { moved: String(moved), added: String(added), dropped: String(dropped.length) })
    )
  }

  /** Every date that would be recorded, each beside the one it takes the place of. */
  private renderTasks(parent: HTMLElement, drafts: BaselineDraft[]): void {
    const compared = drafts.some(({ current }) => current)
    if (compared) {
      const label = parent.createEl('label', { cls: 'pm-baseline-filter' })
      new Checkbox(label).setChecked(this.onlyChanged).onChange((checked) => {
        this.onlyChanged = checked
        draw()
      })
      label.createSpan({ text: t('baseline.onlyChanged') })
    }
    const scroll = parent.createDiv('pm-review-scroll pm-baseline-scroll')
    const draw = (): void => {
      scroll.empty()
      const table = scroll.createEl('table', { cls: 'pm-review-table pm-baseline-view' })
      const columns = [t('plan.task'), t('baseline.start'), t('baseline.due')]
      if (compared) columns.push(t('baseline.before'), t('baseline.difference'))
      const head = table.createEl('thead').createEl('tr')
      for (const text of columns) head.createEl('th', { text })
      const body = table.createEl('tbody')
      for (const draft of drafts) this.renderProject(body, draft, columns.length, drafts.length > 1)
    }
    draw()
  }

  private renderProject(body: HTMLElement, draft: BaselineDraft, columns: number, named: boolean): void {
    const { ref, current, version, tasks } = draft
    const before = current && byId(current.tasks)
    const changes = before && compareTasks(tasks, before)
    const same = changes && !changes.moved && !changes.added && !changes.dropped.length
    if (named) {
      const cell = body
        .createEl('tr', { cls: 'pm-baseline-group' })
        .createEl('td', { attr: { colspan: String(columns) } })
      cell.createSpan({ cls: 'pm-attention-dot' }).style.setProperty('--pm-glyph-color', ref.color)
      cell.createSpan({ cls: 'pm-baseline-name', text: ref.title })
      const versions = current
        ? `v${current.version} (${formatDateLong(current.date)}) → v${version}`
        : `${t('baseline.noneYet')} → v${version}`
      cell.createSpan({ cls: 'pm-card-note', text: versions })
      if (same) cell.createSpan({ cls: 'pm-card-note', text: t('baseline.same') })
      else if (!tasks.length) cell.createSpan({ cls: 'pm-card-note', text: t('baseline.noTasks') })
    } else if (same && this.onlyChanged) {
      body.createEl('tr').createEl('td', { text: t('baseline.same'), attr: { colspan: String(columns) } })
    }
    const row = (task: BaselineTask, dates: string[], difference: string, late: boolean): void => {
      const tr = body.createEl('tr')
      renderTaskName(tr.createEl('td'), task)
      for (const date of dates) tr.createEl('td', { text: formatDateLong(date) || '—' })
      if (columns > 3) tr.createEl('td', { cls: late ? 'pm-plan-late' : '', text: difference })
    }
    for (const task of tasks) {
      const known = before?.get(task.id)
      const days = before ? movedBy(task, before) : 0
      if (this.onlyChanged && before && known && days === 0) continue
      const dates = [task.start, task.due]
      if (columns > 3) dates.push(known?.due ?? '')
      const text = before ? changeText(task, before) : t('baseline.added')
      row(task, dates, text, (days ?? 0) > 0)
    }
    for (const task of changes?.dropped ?? []) row(task, ['', '', task.due], t('baseline.removed'), false)
  }

  private async save(reason: string, confirm: ButtonComponent, drafts: BaselineDraft[]): Promise<void> {
    if (this.saving) return
    this.saving = true
    confirm.setDisabled(true)
    try {
      await setBaseline(this.plugin, this.ref.path, { reason, confirmed: draftSignature(drafts) })
    } catch (e) {
      if (e instanceof BaselineChangedError) {
        this.saving = false
        await this.fill(reason, drafts)
        return
      }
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
