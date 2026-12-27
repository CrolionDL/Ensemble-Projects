import { ButtonComponent, ExtraButtonComponent, Modal, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { ProjectRef, SnapshotRef } from '#store'
import {
  type SnapshotProject,
  daysBetween,
  deviationText,
  formatDateLong,
  formatDateShort,
  percentText,
  planStateLabel,
  t,
  thresholdRules,
  tn
} from '@dotpm/core'
import { renderPlanState, safeAsync } from '@dotpm/ui'
import { depthOf } from './SnapshotModal'

export interface SnapshotViewOptions {
  /** The project looked at, which the figures at the top are of. */
  ref: ProjectRef
  snapshotId: string
  /** The page underneath, for the note to open in. */
  leaf: WorkspaceLeaf
}

/** A saved week as it stood, with the weeks before and after a step away. */
class SnapshotViewModal extends Modal {
  private snapshots: SnapshotRef[]
  private at: number
  private projectId: string

  constructor(
    private plugin: PMPlugin,
    private opts: SnapshotViewOptions
  ) {
    super(plugin.app)
    this.snapshots = plugin.index.snapshotsOf(opts.ref)
    this.at = this.snapshots.findIndex((snapshot) => snapshot.id === opts.snapshotId)
    this.projectId = opts.ref.id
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
    if (this.snapshots[this.at + by]) {
      this.at += by
      this.render()
    }
    return false
  }

  private render(): void {
    const { contentEl } = this
    const snapshot = this.snapshots.at(this.at)
    const project = snapshot?.projects.find(({ id }) => id === this.projectId)
    contentEl.empty()
    if (!snapshot || !project) return
    this.setTitle(t('snapshot.title'))

    const nav = contentEl.createDiv('pm-week-nav')
    const arrow = (icon: string, tip: string, by: number): void => {
      const button = new ExtraButtonComponent(nav).setIcon(icon).setTooltip(tip)
      button.setDisabled(!this.snapshots[this.at + by])
      button.onClick(() => this.step(by))
    }
    arrow('chevron-left', t('snapshot.earlier'), -1)
    nav.createSpan({ cls: 'pm-week-date', text: formatDateLong(snapshot.date) })
    arrow('chevron-right', t('snapshot.later'), 1)
    nav.createSpan({
      cls: 'pm-card-note',
      text: t('snapshot.position', { at: String(this.at + 1), count: String(this.snapshots.length) })
    })

    const before = this.snapshots[this.at - 1]?.projects.find(({ id }) => id === this.projectId)
    this.renderFigures(contentEl, project, before)
    this.renderProjects(contentEl, snapshot)
    this.renderMilestones(contentEl, snapshot)
    if (snapshot.note) {
      this.heading(contentEl, t('snapshot.noteShort'))
      contentEl.createDiv({ cls: 'pm-week-note', text: snapshot.note })
    }

    const foot = contentEl.createDiv('pm-week-foot')
    const rules = foot.createDiv('pm-week-rules')
    for (const { state, text } of thresholdRules(project)) {
      const rule = rules.createDiv('pm-week-rule')
      rule.createSpan({ cls: `pm-week-rule-name pm-week-rule-name--${state}`, text: planStateLabel(state) })
      rule.createSpan({ text })
    }
    new ButtonComponent(foot).setButtonText(t('snapshot.openNote')).onClick(
      safeAsync(async () => {
        this.close()
        await this.plugin.openAsMarkdown(snapshot.path, this.opts.leaf)
      })
    )
  }

  private heading(parent: HTMLElement, text: string): void {
    parent.createEl('h4', { cls: 'pm-week-heading', text })
  }

  /** The project looked at, against the snapshot before this one. */
  private renderFigures(parent: HTMLElement, project: SnapshotProject, before: SnapshotProject | undefined): void {
    const card = parent.createDiv('pm-week-summary')
    const head = card.createDiv('pm-week-summary-head')
    head.createSpan({ cls: 'pm-week-project', text: project.title })
    renderPlanState(head, project.state)
    if (project.state !== project.lagState) head.createSpan({ cls: 'pm-card-note', text: t('heatmap.keyLate') })

    const figures = card.createDiv('pm-week-figures')
    const figure = (label: string, value: string, note = ''): void => {
      const cell = figures.createDiv('pm-week-figure')
      cell.createDiv({ cls: 'pm-week-figure-label', text: label })
      cell.createDiv({ cls: 'pm-week-figure-value', text: value })
      cell.createDiv({ cls: 'pm-week-figure-note', text: note })
    }
    const change = (now: number | null, then: number | null | undefined): string => {
      if (now === null || then === null || then === undefined) return ''
      const points = Math.round((now - then) * 10) / 10
      if (points === 0) return t('snapshot.unchanged')
      return t('snapshot.change', { points: `${points > 0 ? '+' : '−'}${Math.abs(points)}%` })
    }
    const { actual, expected, deviation, forecast, finish } = project
    figure(t('plan.actual'), actual === null ? '—' : percentText(actual), change(actual, before?.actual))
    figure(
      t('plan.expected'),
      expected === null || deviation === null ? '—' : percentText(expected),
      project.baseline === null ? t('plan.noBaseline') : `${t('plan.heading')} v${project.baseline}`
    )
    figure(
      t('plan.deviation'),
      deviation === null ? '—' : deviationText(deviation, project),
      change(deviation, before?.deviation)
    )
    const late = finish && forecast ? daysBetween(finish, forecast) : 0
    figure(
      t('plan.expectedFinish'),
      forecast ? formatDateShort(forecast) : '—',
      late > 0 ? tn('plan.daysLate', late) : ''
    )
    if (project.byDate) card.createDiv({ cls: 'pm-card-note', text: tn('progress.byDateCount', project.byDate) })
  }

  private renderProjects(parent: HTMLElement, { projects }: SnapshotRef): void {
    this.heading(parent, t('snapshot.projects'))
    const list = parent.createDiv('pm-week-projects')
    for (const project of projects) {
      const { actual, expected, deviation } = project
      const row = list.createEl('button', { cls: 'pm-week-row' })
      const chosen = project.id === this.projectId
      row.toggleClass('is-active', chosen)
      row.setAttribute('aria-pressed', String(chosen))
      const name = row.createSpan({ cls: 'pm-week-name', text: project.title })
      name.style.setProperty('--pm-snapshot-depth', String(depthOf(project.id, projects)))
      const bar = row.createSpan('pm-week-bar')
      bar.addClass(`pm-week-bar--${project.state ?? 'none'}`)
      bar.createSpan('pm-week-bar-fill').style.width = `${actual ?? 0}%`
      if (expected !== null && deviation !== null) {
        bar.createSpan('pm-week-bar-mark').style.left = `${expected}%`
      }
      row.createSpan({ cls: 'pm-week-percent', text: actual === null ? '—' : percentText(actual) })
      row.createSpan({ cls: 'pm-week-lag', text: deviation === null ? '—' : deviationText(deviation, project) })
      renderPlanState(row.createSpan('pm-week-state'), project.state)
      row.addEventListener('click', () => {
        // Its own weeks: one added later is missing from the early ones.
        const ref = this.plugin.index.projectRefs(true).find(({ id }) => id === project.id)
        const id = this.snapshots[this.at].id
        this.projectId = project.id
        if (ref) this.snapshots = this.plugin.index.snapshotsOf(ref)
        this.at = this.snapshots.findIndex((snapshot) => snapshot.id === id)
        this.render()
      })
    }
    parent.createDiv({ cls: 'pm-card-note', text: t('snapshot.barHint') })
  }

  private renderMilestones(parent: HTMLElement, { milestones, projects }: SnapshotRef): void {
    if (!milestones.length) return
    this.heading(parent, t('plan.keyMilestone'))
    const list = parent.createDiv('pm-week-stones')
    for (const { title, projectId, planned, forecast, done } of milestones) {
      const row = list.createDiv('pm-week-stone')
      row.createSpan({ cls: `pm-week-stone-mark${done ? ' is-done' : ''}` })
      const name = row.createDiv('pm-week-stone-name')
      name.createSpan({ text: title })
      name.createSpan({ cls: 'pm-card-note', text: projects.find(({ id }) => id === projectId)?.title ?? '' })
      const late = planned && forecast ? daysBetween(planned, forecast) : 0
      if (late > 0) row.createSpan({ cls: 'pm-week-stone-late', text: tn('plan.daysLate', late) })
      row.createSpan({ text: forecast || planned ? formatDateLong(forecast || planned) : '—' })
      row.createSpan({ cls: 'pm-week-stone-state', text: done ? t('snapshot.reached') : t('snapshot.ahead') })
    }
  }
}

export function openSnapshotView(plugin: PMPlugin, opts: SnapshotViewOptions): void {
  new SnapshotViewModal(plugin, opts).open()
}
