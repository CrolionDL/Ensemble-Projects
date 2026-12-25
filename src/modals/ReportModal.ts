import { ButtonComponent, DropdownComponent, Modal, Notice } from 'obsidian'
import type PMPlugin from '#main'
import { type WeekSnapshot, formatDateLong, t, today } from '@dotpm/core'
import { renderDateControl, safeAsync } from '@dotpm/ui'
import { type ProjectRef, type TaskRef, takeSnapshot } from '#store'
import {
  type ReportCandidate,
  type ReportKind,
  type ReportPeriod,
  type ReportTexts,
  buildReport,
  defaultPeriod,
  reportCandidates,
  reportSnapshots
} from '../report/reportData'
import { exportReport } from '../report/exportReport'
import { canPrintPdf } from '../report/pdf'

/** What was typed for a project, kept until Obsidian closes so that a stray click loses nothing. */
const drafts = new Map<string, ReportTexts>()

const NOW = 'now'

/** Picks the day and the period, takes the parts written by hand, and says what goes in. */
export class ReportModal extends Modal {
  private day = NOW
  private period!: ReportPeriod
  private saved: WeekSnapshot[] = []
  private current!: WeekSnapshot
  /** Marks set here, ahead of the index catching up with the notes. */
  private marks = new Map<string, boolean>()
  private working = false
  private listEl!: HTMLElement

  constructor(
    private plugin: PMPlugin,
    private ref: ProjectRef
  ) {
    super(plugin.app)
  }

  onOpen(): void {
    this.modalEl.addClass('pm-modal', 'pm-baseline-modal', 'pm-report-modal')
    this.setTitle(t('report.title'))
    this.pickProject()
  }

  private get snapshot(): WeekSnapshot {
    return this.saved.find((snapshot) => snapshot.date === this.day) ?? this.current
  }

  private pickProject(): void {
    const { index } = this.plugin
    this.saved = reportSnapshots(index, this.ref)
    this.current = takeSnapshot(index, this.ref)
    this.day = NOW
    this.period = defaultPeriod(this.current.date, [...this.saved].reverse())
    this.render()
  }

  private render(): void {
    const { contentEl, plugin } = this
    contentEl.empty()
    contentEl.createDiv({ cls: 'pm-baseline-intro', text: t('report.intro') })

    const grid = contentEl.createDiv('pm-report-fields')
    const field = (label: string): HTMLElement => {
      const cell = grid.createDiv('pm-report-field')
      cell.createDiv({ cls: 'pm-prop-label', text: label })
      return cell
    }
    const { index } = plugin
    const projects = index.rootRefs().flatMap((root) => [root, ...index.descendantRefs(root.path)])
    if (!projects.some((project) => project.path === this.ref.path)) projects.unshift(this.ref)
    const project = new DropdownComponent(field(t('common.project')))
    for (const { path, title } of projects) project.addOption(path, title)
    project.setValue(this.ref.path).onChange((path) => {
      this.ref = index.projectRef(path) ?? this.ref
      this.pickProject()
    })

    const day = new DropdownComponent(field(t('report.asOf')))
    day.addOption(NOW, t('report.now', { date: formatDateLong(today().toString()) }))
    for (const { date } of this.saved) day.addOption(date, t('report.fromSnapshot', { date: formatDateLong(date) }))
    day.setValue(this.day).onChange((value) => {
      this.day = value
      this.period = defaultPeriod(this.snapshot.date, [...this.saved].reverse())
      this.render()
    })
    const dateField = (label: string, key: keyof ReportPeriod, valid: (value: string) => boolean): void => {
      renderDateControl({
        container: field(label),
        value: this.period[key],
        onChange: (value) => {
          if (valid(value)) this.period[key] = value
          else new Notice(t('report.badPeriod'))
          this.render()
        }
      })
    }
    dateField(t('report.from'), 'from', (value) => !!value && value <= this.snapshot.date)
    dateField(t('report.next'), 'next', (value) => !!value && value >= this.snapshot.date)

    const texts = drafts.get(this.ref.id) ?? { conclusion: '', risks: '', needs: '' }
    drafts.set(this.ref.id, texts)
    const text = (key: keyof ReportTexts, label: string, hint: string): void => {
      const wrap = contentEl.createEl('label', { cls: 'pm-baseline-reason' })
      wrap.createSpan({ cls: 'pm-prop-label', text: label })
      const area = wrap.createEl('textarea', { cls: 'pm-input', attr: { rows: '2', placeholder: hint } })
      area.value = texts[key]
      area.addEventListener('input', () => (texts[key] = area.value))
    }
    text('conclusion', t('report.conclusion'), t('report.conclusionHint'))
    text('risks', t('report.risks'), t('report.lineHint'))
    text('needs', t('report.needs'), t('report.lineHint'))

    this.listEl = contentEl.createDiv('pm-report-tasks')
    this.renderTasks()

    const buttons = contentEl.createDiv('pm-modal-btn-row')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    const html = new ButtonComponent(buttons).setButtonText(t('report.exportHtml'))
    html.onClick(safeAsync(() => this.export('html', buttons)))
    if (!canPrintPdf()) return
    new ButtonComponent(buttons)
      .setButtonText(t('report.exportPdf'))
      .setCta()
      .onClick(safeAsync(() => this.export('pdf', buttons)))
  }

  private isExternal(task: TaskRef): boolean {
    return this.marks.get(task.id) ?? task.external === true
  }

  /** What the period calls for. A tick is the mark on the task itself, the same one its editor shows. */
  private renderTasks(): void {
    const { listEl } = this
    listEl.empty()
    const candidates = reportCandidates(this.plugin.index, this.ref, this.snapshot, this.period)
    const shown = candidates.filter(({ task }) => this.isExternal(task)).length
    const head = listEl.createDiv('pm-report-tasks-head')
    head.createSpan({ cls: 'pm-prop-label', text: t('report.tasks') })
    head.createSpan({ cls: 'pm-card-note', text: t('report.tasksShown', { shown, total: candidates.length }) })
    listEl.createDiv({ cls: 'pm-modal-hint', text: t('report.tasksHint') })
    if (!candidates.length) return
    const box = listEl.createDiv('pm-report-list')
    const kinds: [ReportKind, string][] = [
      ['milestone', t('report.milestones')],
      ['done', t('report.done')],
      ['ahead', t('report.ahead', { date: formatDateLong(this.period.next) })]
    ]
    for (const [kind, title] of kinds) {
      const entries = candidates.filter((candidate) => candidate.kind === kind)
      if (!entries.length) continue
      box.createDiv({ cls: 'pm-report-kind', text: title })
      for (const entry of entries) this.renderCandidate(box, entry)
    }
  }

  private renderCandidate(parent: HTMLElement, { task, project }: ReportCandidate): void {
    const row = parent.createEl('label', { cls: 'pm-report-task' })
    const check = row.createEl('input', { type: 'checkbox' })
    check.checked = this.isExternal(task)
    row.createSpan({ cls: 'pm-report-task-title', text: task.title })
    row.createSpan({ cls: 'pm-card-note', text: project.title })
    check.addEventListener(
      'change',
      safeAsync(async () => {
        const external = check.checked
        check.disabled = true
        try {
          const loaded = await this.plugin.store.loadProjectByPath(project.path)
          if (!loaded) throw new Error(t('plan.projectMissing', { path: project.path }))
          await this.plugin.store.updateTask(loaded, task.id, { external: external || undefined })
          this.marks.set(task.id, external)
        } catch (e) {
          new Notice(e instanceof Error ? e.message : String(e))
        }
        const { scrollTop } = this.contentEl
        const at = this.listEl.querySelector('.pm-report-list')?.scrollTop ?? 0
        this.renderTasks()
        this.contentEl.scrollTop = scrollTop
        const list = this.listEl.querySelector('.pm-report-list')
        if (list) list.scrollTop = at
      })
    )
  }

  private async export(format: 'html' | 'pdf', buttons: HTMLElement): Promise<void> {
    if (this.working) return
    this.working = true
    const all = Array.from(buttons.querySelectorAll('button'))
    for (const button of all) button.disabled = true
    try {
      const report = buildReport(
        this.plugin.index,
        this.ref,
        this.snapshot,
        this.period,
        drafts.get(this.ref.id) ?? { conclusion: '', risks: '', needs: '' },
        (task) => this.isExternal(task)
      )
      if (!report) throw new Error(t('plan.projectMissing', { path: this.ref.path }))
      await exportReport(this.plugin, this.ref, report, format)
      this.close()
    } catch (e) {
      new Notice(e instanceof Error ? e.message : String(e))
    } finally {
      this.working = false
      for (const button of all) button.disabled = false
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** For a project, or without one for the first there is. */
export function openReport(plugin: PMPlugin, projectPath?: string): void {
  const { index } = plugin
  const ref = projectPath ? index.projectRef(projectPath) : index.rootRefs()[0]
  if (ref) new ReportModal(plugin, ref).open()
  else new Notice(t('snapshot.noProjects'))
}
