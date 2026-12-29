import { ButtonComponent, DropdownComponent, Modal, Notice, debounce } from 'obsidian'
import type PMPlugin from '#main'
import { type WeekSnapshot, findTaskById, formatDateLong, t, today } from '@dotpm/core'
import { dressSelect, renderDateControl, safeAsync } from '@dotpm/ui'
import { type ProjectRef, type TaskRef, reportSnapshots, takeSnapshot } from '#store'
import {
  type PeriodProject,
  type Report,
  type ReportKind,
  type ReportNames,
  type ReportPeriod,
  type ReportTexts,
  buildReport,
  defaultPeriod,
  projectName,
  projectsIn,
  reportCandidates,
  tasksIn
} from '../report/reportData'
import { periodChanges } from '../report/changes'
import { exportReport } from '../report/exportReport'
import { openOnDisk, projectNamesOnDisk } from '../report/openTasks'
import { canPrintPdf } from '../report/pdf'
import { renderReportHtml } from '../report/reportHtml'

/** What was typed for a project, kept until Obsidian closes so that a stray click loses nothing. */
const drafts = new Map<string, ReportTexts>()

const NOW = 'now'
const NO_TEXTS: ReportTexts = { conclusion: '', risks: '', needs: '' }
const PREVIEW_MS = 250
const MAX_NAMED = 5

function namesOf(tasks: TaskRef[]): string {
  const names = tasks.slice(0, MAX_NAMED).map((task) => task.title)
  if (tasks.length > MAX_NAMED) names.push(t('panel.more', { count: tasks.length - MAX_NAMED }))
  return names.join(t('report.auto.nameSeparator'))
}

/** Picks the day and the period, takes the parts written by hand, and says what goes in. */
export class ReportModal extends Modal {
  private day = NOW
  private period!: ReportPeriod
  private saved: WeekSnapshot[] = []
  private current!: WeekSnapshot
  /** Marks set here, ahead of the index catching up with the notes. */
  private marks = new Map<string, boolean>()
  /** Marks on their way to a note, by task, and those that didn't get there. Either one holds the export back. */
  private saving = new Map<string, Promise<void>>()
  private unsaved = new Map<string, TaskRef>()
  private working = false
  private listEl!: HTMLElement
  private statusEl!: HTMLElement
  private previewEl!: HTMLIFrameElement
  /** The page as the preview shows it. Only this may be exported. */
  private shown = ''
  private exportButtons: ButtonComponent[] = []
  private readonly previewSoon = debounce(() => this.renderPreview(), PREVIEW_MS, true)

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
    dressSelect(project.selectEl)
    dressSelect(day.selectEl)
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

    const texts = drafts.get(this.ref.id) ?? { ...NO_TEXTS }
    drafts.set(this.ref.id, texts)
    this.renderBasis()
    const more = contentEl.createEl('details', { cls: 'pm-report-more' })
    more.open = Object.values(texts).some((value: string) => value.trim() !== '')
    more.createEl('summary', { text: t('report.byHand') })
    const text = (key: keyof ReportTexts, label: string, hint: string): void => {
      const wrap = more.createEl('label', { cls: 'pm-baseline-reason' })
      wrap.createSpan({ cls: 'pm-prop-label', text: label })
      const area = wrap.createEl('textarea', { cls: 'pm-input', attr: { rows: '2', placeholder: hint } })
      area.value = texts[key]
      area.addEventListener('input', () => {
        texts[key] = area.value
        this.previewSoon()
      })
    }
    text('conclusion', t('report.addition'), t('report.additionHint'))
    text('risks', t('report.risks'), t('report.lineHint'))
    text('needs', t('report.needs'), t('report.lineHint'))

    this.listEl = contentEl.createDiv('pm-report-tasks')
    this.renderTasks()

    contentEl.createDiv({ cls: 'pm-prop-label', text: t('report.preview') })
    // The page as a file has it: no scripts, nothing loaded, and no way out of its frame.
    this.previewEl = contentEl.createEl('iframe', {
      cls: 'pm-report-preview',
      attr: { sandbox: '', title: t('report.preview') }
    })
    this.renderPreview()

    this.statusEl = contentEl.createDiv({ cls: 'pm-report-status', attr: { role: 'status' } })
    const buttons = contentEl.createDiv('pm-modal-btn-row pm-report-buttons')
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
    const html = new ButtonComponent(buttons).setButtonText(t('report.exportHtml'))
    html.onClick(safeAsync(() => this.export('html')))
    this.exportButtons = [html]
    if (canPrintPdf()) {
      const pdf = new ButtonComponent(buttons).setButtonText(t('report.exportPdf')).setCta()
      pdf.onClick(safeAsync(() => this.export('pdf')))
      this.exportButtons.push(pdf)
    }
    this.syncExport()
  }

  /** What the figures and changes are worked out from. */
  private renderBasis(): void {
    const { previous, datesKnown } = periodChanges(this.plugin.index, this.ref, this.snapshot, this.period)
    const note = !previous ? 'report.noPrevious' : datesKnown ? 'report.compared' : 'report.noDates'
    const hint = (text: string): HTMLElement => this.contentEl.createDiv({ cls: 'pm-modal-hint', text })
    hint(t(note, { date: formatDateLong(previous?.date ?? '') }))
    if (!this.snapshot.tasks) hint(t('report.noFacts'))
    const { index } = this.plugin
    const projects = projectsIn(index, this.ref, this.snapshot).filter(({ ref }) => !ref).length
    const tasks = tasksIn(index, this.ref, this.snapshot).filter(({ task }) => !task).length
    if (projects || tasks) hint(t('report.unnamed', { projects, tasks }))
  }

  private report(isOpen = (task: TaskRef): boolean => this.isExternal(task), names?: ReportNames): Report {
    const { index } = this.plugin
    const texts = drafts.get(this.ref.id) ?? NO_TEXTS
    const report = buildReport(index, this.ref, this.snapshot, this.period, texts, isOpen, names)
    if (!report) throw new Error(t('plan.projectMissing', { path: this.ref.path }))
    return report
  }

  private renderPreview(report?: Report): void {
    let html: string
    try {
      html = renderReportHtml(report ?? this.report())
    } catch {
      html = ''
    }
    if (html === this.shown && this.previewEl.srcdoc) return
    this.shown = html
    this.previewEl.srcdoc = html
  }

  /** Says why nothing can be exported yet, with a way on where there is one. */
  private syncExport(): void {
    const { statusEl, saving, unsaved } = this
    const held = saving.size > 0 || unsaved.size > 0
    for (const button of this.exportButtons) button.setDisabled(held || this.working)
    statusEl.empty()
    if (saving.size) statusEl.setText(t('report.markSaving'))
    else if (unsaved.size) {
      const waiting = [...unsaved.values()]
      statusEl.createSpan({ text: t('report.markFailed', { names: namesOf(waiting) }) })
      new ButtonComponent(statusEl).setButtonText(t('report.retry')).onClick(() => {
        for (const task of waiting) this.saveMark(task)
      })
    }
    statusEl.toggleClass('pm-report-status--failed', !saving.size && unsaved.size > 0)
  }

  private isExternal(task: TaskRef): boolean {
    return this.marks.get(task.id) ?? task.external === true
  }

  /** What the period calls for. A tick is the mark on the task itself, the same one its editor shows. */
  private renderTasks(): void {
    const { listEl } = this
    listEl.empty()
    const { index } = this.plugin
    const found = reportCandidates(index, this.ref, this.snapshot, this.period)
    const gates = new Set(found.filter(({ kind }) => kind === 'milestone').map(({ task }) => task.id))
    const changed = periodChanges(index, this.ref, this.snapshot, this.period).list.filter(
      ({ task }) => !gates.has(task.id)
    )
    const changedIds = new Set(changed.map(({ task }) => task.id))
    // Each task once, though the report may name it both as late and as work ahead.
    const candidates: { kind: ReportKind | 'changed'; task: TaskRef; project: PeriodProject }[] = [
      ...changed.map(({ task, project }) => ({ kind: 'changed' as const, task, project })),
      ...found.filter(({ task }) => !changedIds.has(task.id))
    ]
    const shown = candidates.filter(({ task }) => this.isExternal(task)).length
    const head = listEl.createDiv('pm-report-tasks-head')
    head.createSpan({ cls: 'pm-prop-label', text: t('report.tasks') })
    head.createSpan({ cls: 'pm-card-note', text: t('report.tasksShown', { shown, total: candidates.length }) })
    listEl.createDiv({ cls: 'pm-modal-hint', text: t('report.tasksHint') })
    if (!candidates.length) return
    const box = listEl.createDiv('pm-report-list')
    const kinds: [ReportKind | 'changed', string][] = [
      ['milestone', t('report.milestones')],
      ['changed', t('report.changes')],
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

  private renderCandidate(parent: HTMLElement, { task, project }: { task: TaskRef; project: PeriodProject }): void {
    const row = parent.createEl('label', { cls: 'pm-report-task' })
    const check = row.createEl('input', { type: 'checkbox' })
    check.checked = this.isExternal(task)
    row.createSpan({ cls: 'pm-report-task-title', text: task.title })
    row.createSpan({ cls: 'pm-card-note', text: projectName(project) })
    const was = this.snapshot.milestones.find(({ id }) => id === task.id)?.title
    if (was && was !== task.title) row.createSpan({ cls: 'pm-card-note', text: t('report.oldName', { title: was }) })
    check.addEventListener('change', () => {
      this.marks.set(task.id, check.checked)
      this.redrawTasks()
      this.renderPreview()
      this.saveMark(task)
    })
  }

  private redrawTasks(): void {
    const { scrollTop } = this.contentEl
    const at = this.listEl.querySelector('.pm-report-list')?.scrollTop ?? 0
    this.renderTasks()
    this.contentEl.scrollTop = scrollTop
    const list = this.listEl.querySelector('.pm-report-list')
    if (list) list.scrollTop = at
  }

  /** Writes the mark as it is ticked by then, one write at a time for a task. */
  private saveMark(task: TaskRef): void {
    const write = async (): Promise<void> => {
      try {
        await this.saving.get(task.id)
        const external = this.isExternal(task)
        // Where the task is now, which since the snapshot may be another project.
        const path = this.plugin.index.taskAt(task.path)?.projectPath ?? task.projectPath ?? ''
        const loaded = await this.plugin.store.loadProjectByPath(path)
        if (!loaded || !findTaskById(loaded, task.id)) throw new Error(t('plan.projectMissing', { path }))
        await this.plugin.store.updateTask(loaded, task.id, { external: external || undefined })
        this.unsaved.delete(task.id)
      } catch (e) {
        console.error('[PM]', e)
        this.unsaved.set(task.id, task)
      }
    }
    const saving = write()
    this.saving.set(task.id, saving)
    this.syncExport()
    void saving.finally(() => {
      if (this.saving.get(task.id) === saving) this.saving.delete(task.id)
      this.syncExport()
    })
  }

  /** The report from the marks as the notes have them now, whatever was ticked or read before. */
  private async checkedReport(): Promise<Report> {
    const { index } = this.plugin
    const listed = new Map(
      [
        ...reportCandidates(index, this.ref, this.snapshot, this.period),
        ...periodChanges(index, this.ref, this.snapshot, this.period).list
      ].map(({ task }) => [task.id, task])
    )
    const named = [...listed.values()].filter((task) => this.isExternal(task))
    const open = await openOnDisk(this.app, named)
    const closed = named.filter((task) => !open.has(task.id))
    if (closed.length) {
      for (const task of closed) this.marks.set(task.id, false)
      this.redrawTasks()
      new Notice(t('report.markChanged', { names: namesOf(closed) }), 10_000)
    }
    const projects = projectsIn(index, this.ref, this.snapshot).flatMap(({ ref }) => ref ?? [])
    const called = await projectNamesOnDisk(this.app, projects)
    if (!called.has(this.ref.id)) throw new Error(t('plan.projectMissing', { path: this.ref.path }))
    return this.report((task) => open.has(task.id), {
      task: (task) => open.get(task.id) ?? task.title,
      project: ({ id }) => called.get(id) ?? t('report.unnamedProject')
    })
  }

  private async export(format: 'html' | 'pdf'): Promise<void> {
    if (this.working || this.saving.size || this.unsaved.size) return
    this.working = true
    this.syncExport()
    try {
      const report = await this.checkedReport()
      if (renderReportHtml(report) !== this.shown) {
        this.renderPreview(report)
        this.previewEl.scrollIntoView({ block: 'nearest' })
        new Notice(t('report.previewChanged'), 8000)
        return
      }
      await exportReport(this.plugin, this.ref, report, format)
      this.close()
    } catch (e) {
      new Notice(e instanceof Error ? e.message : String(e))
    } finally {
      this.working = false
      this.syncExport()
    }
  }

  onClose(): void {
    this.previewSoon.cancel()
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
