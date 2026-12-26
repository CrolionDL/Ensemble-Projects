import { clickTarget } from './PMViewRouter'
import {
  ButtonComponent,
  Menu,
  Component,
  type HoverParent,
  type HoverPopover,
  ItemView,
  MarkdownRenderer,
  WorkspaceLeaf,
  type ViewStateResult
} from 'obsidian'
import type PMPlugin from '#main'
import { NativeHeader, crumbsAbove, homeCrumb, renderPageHeader } from '#ui/pageNav'
import { addTabPageItems, refreshTabTitle } from '#ui/tab'
import { handleMarkdownLinks } from '#ui/markdownLinks'
import {
  type Project,
  type Task,
  collectAllTags,
  flattenTasks,
  formatDateLong,
  today,
  dedupePeople,
  t,
  tn
} from '@dotpm/core'
import { personKeyer, type ProjectRef, type ProjectRollup } from '#store'
import {
  safeAsync,
  Avatar,
  EmptyState,
  renderPropRow,
  renderMetricStrip,
  type MetricStat,
  type ViewHeader,
  renderTagChip,
  renderTimeChip,
  renderGlyph
} from '@dotpm/ui'
import { linkedRefs } from './linkedRefs'
import { renderAttention, renderCard, renderMilestones } from './panels'
import { openReport } from '#modals/ReportModal'
import { heatmapSignature, renderHeatmap } from './heatmap'
import { planSignature, renderPlanRows, renderPlanStrip } from './planPanels'
import { dressMenu } from '#ui/PluginMenu'

export const PM_PROJECT_OVERVIEW_VIEW_TYPE = 'ensemble-project-overview'

export interface ProjectOverviewState {
  filePath?: string
  [key: string]: unknown
}

const MAX_TAGS = 8

export class ProjectOverviewView extends ItemView implements HoverParent {
  hoverPopover: HoverPopover | null = null
  plugin: PMPlugin
  private state: ProjectOverviewState = {}
  private project: Project | null = null
  private description = new Component()
  private headerEl!: HTMLElement
  private header: ViewHeader | null = null
  private native!: NativeHeader
  private container!: HTMLElement
  /** Parent, sub-projects and task totals as last drawn, so an unrelated index change doesn't repaint. */
  private signature = ''
  /** The sub-project whose details are open. */
  private selected: string | null = null

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.navigation = true
  }

  getViewType(): string {
    return PM_PROJECT_OVERVIEW_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.project?.title ?? t('common.project')
  }
  getIcon(): string {
    return 'gauge'
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (source === 'more-options') dressMenu(menu)
    const project = this.project
    if (!project) return
    addTabPageItems(menu, this.plugin, this.leaf, project.filePath, ['tasks', 'edit', 'note'])
  }

  async setState(state: ProjectOverviewState, result: ViewStateResult): Promise<void> {
    const changed = state.filePath !== this.state.filePath
    this.state = state
    if (changed) {
      result.history = true
      this.container.scrollTop = 0
    }
    if (changed || !this.project) await this.loadProject()
    await super.setState(state, result)
  }

  getState(): ProjectOverviewState {
    return this.state
  }

  /** Kept with the tab's history, so going back lands where the reader left off. */
  getEphemeralState(): Record<string, unknown> {
    return { ...super.getEphemeralState(), scroll: this.container.scrollTop, selected: this.selected }
  }

  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state)
    const { scroll, selected } = (state ?? {}) as { scroll?: unknown; selected?: unknown }
    if (typeof selected === 'string' && selected !== this.selected) {
      this.selected = selected
      this.render()
    }
    if (typeof scroll === 'number') this.container.scrollTop = scroll
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    this.contentEl.empty()
    this.contentEl.addClass('pm-root')
    this.headerEl = this.contentEl.createDiv('pm-vh-mount')
    this.native = new NativeHeader(this, this.plugin)
    this.container = this.contentEl.createDiv('pm-overview')
    this.register(
      this.plugin.store.onProjectChanged((path) => {
        if (path !== this.project?.filePath) return
        refreshTabTitle(this.leaf)
        this.render()
      })
    )
    this.register(this.plugin.index.onNoteColorChange(() => this.render()))
    this.register(
      this.plugin.index.onChange(() => {
        if (this.project && this.signature !== this.sign(this.project)) this.render()
      })
    )
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.header?.destroy()
    this.header = null
    this.description.unload()
    this.contentEl.empty()
    return Promise.resolve()
  }

  private async loadProject(): Promise<void> {
    const path = this.state.filePath
    this.project = path ? await this.plugin.store.loadProjectByPath(path) : null
    refreshTabTitle(this.leaf)
    if (!this.project) {
      this.renderMissing()
      return
    }
    this.render()
  }

  private renderMissing(): void {
    this.container.empty()
    this.renderPageHeader(null)
    new EmptyState(this.container).setIcon('📋').setTitle(t('project.missingTitle')).setBody(t('project.missingBody'))
  }

  render(): void {
    const project = this.project
    if (!project) return
    this.container.empty()
    this.signature = this.sign(project)

    const tasks = flattenTasks(project.tasks)
      .map((entry) => entry.task)
      .filter((task) => !task.archived)
    const rollup = this.totals(project)
    const refs = this.subtree(project)

    this.renderPageHeader(project)
    this.renderArchivedBanner(project)
    this.renderHeader(project, rollup)
    const ref = this.plugin.index.projectRef(project.filePath)
    if (ref) renderPlanStrip(this.container, this.plugin, ref)
    this.renderMetrics(this.container, rollup, refs)
    const grid = this.container.createDiv('pm-page-grid')
    const main = grid.createDiv('pm-page-main')
    const side = grid.createDiv('pm-page-side')

    this.renderProgress(main, project)
    if (ref) {
      const children = this.children(project).map((child) => ({ ref: child, level: 'child' as const }))
      renderHeatmap(main, this.plugin, [{ ref, level: 'head' as const }, ...children], this.leaf, ref.path)
    }
    renderMilestones(main, this.plugin, refs)
    this.renderDescription(main, project)
    renderAttention(side, this.plugin, refs)
    this.renderProperties(side, project, tasks, rollup)
  }

  /** The project and everything under it that its totals count. */
  private subtree(project: Project): ProjectRef[] {
    const { index } = this.plugin
    const ref = index.projectRef(project.filePath)
    return ref ? [ref, ...index.descendantRefs(ref.path, index.isArchived(ref.path))] : []
  }

  private sign(project: Project): string {
    const { index } = this.plugin
    return JSON.stringify([
      index.parentOf(project.filePath)?.path ?? '',
      index.isArchived(project.filePath),
      this.totals(project),
      [index.projectRef(project.filePath), ...this.children(project)].map(
        (ref) => ref && planSignature(this.plugin, ref)
      ),
      this.subtree(project).map((ref) => [
        ref.title,
        index.taskRefs(ref.path).map((task) => {
          const before = task.type === 'milestone' ? index.predecessorSummary(task.dependencies) : null
          const waiting = before && [before.done, before.total, before.percent, before.open.map((open) => open.title)]
          return [task.title, task.status, task.type, task.due, waiting]
        })
      ]),
      heatmapSignature(this.plugin, this.subtree(project)),
      this.children(project).map((child) => {
        const { total, done, overdue, progress } = index.rollupSummary(child)
        return [child.path, index.isArchived(child.path), total, done, overdue, progress]
      })
    ])
  }

  /** Counted across the project and its sub-projects, the way its row in the project list counts them. */
  private totals(project: Project): ProjectRollup {
    const ref = this.plugin.index.projectRef(project.filePath)
    if (!ref) {
      return { total: 0, cancelled: 0, done: 0, overdue: 0, latestDue: '', logged: 0, estimate: 0, progress: 0 }
    }
    const totals = this.plugin.index.rollupSummary(ref)
    return {
      ...totals,
      logged: Math.round(totals.logged * 10) / 10,
      estimate: Math.round(totals.estimate * 10) / 10
    }
  }

  /** An archived project shows its sub-projects, which are archived with it; a live one shows the live ones. */
  private children(project: Project): ProjectRef[] {
    const archived = this.plugin.index.isArchived(project.filePath)
    return this.plugin.index.childRefs(project.filePath, archived || this.plugin.settings.showArchivedProjects)
  }

  private renderArchivedBanner(project: Project): void {
    if (!this.plugin.index.isArchived(project.filePath)) return
    const banner = this.container.createDiv('pm-overview-banner')
    const ancestor = this.plugin.index.ancestorRefs(project.filePath).find((ref) => ref.archived)
    banner.createSpan({
      text:
        project.archived || !ancestor
          ? t('overview.archivedBanner')
          : t('overview.archivedWithBanner', { title: ancestor.title })
    })
    if (project.archived) {
      new ButtonComponent(banner)
        .setButtonText(t('common.unarchive'))
        .onClick(safeAsync(() => this.plugin.setProjectArchived(project.filePath, false)))
    }
  }

  private renderPageHeader(project: Project | null): void {
    const above = project
      ? crumbsAbove(this.plugin, project.filePath, 'overview', this.leaf)
      : [homeCrumb(this.plugin, this.leaf)]
    this.header?.destroy()
    this.header = renderPageHeader(this.headerEl, this.native, {
      icon: project?.icon,
      color: project?.color,
      title: project?.title ?? t('common.project'),
      above
    })
  }

  private renderHeader(project: Project, rollup: ProjectRollup): void {
    const header = this.container.createDiv('pm-overview-header')
    const tile = header.createDiv({ cls: 'pm-overview-icon' })
    tile.style.setProperty('--pm-overview-tint', project.color)
    renderGlyph(tile, { icon: project.icon, color: project.color })

    const identity = header.createDiv('pm-overview-identity')
    identity.createDiv({ cls: 'pm-overview-title', text: project.title })
    const children = this.children(project).length
    const bits = [tn('overview.tasksDone', rollup.total, { done: rollup.done })]
    if (children) bits.push(tn('overview.subProjects', children))
    if (project.teamMembers.length) bits.push(tn('overview.members', project.teamMembers.length))
    identity.createDiv({ cls: 'pm-overview-subline', text: bits.join(' · ') })

    const actions = header.createDiv('pm-overview-actions')
    if (!this.plugin.index.isArchived(project.filePath)) {
      new ButtonComponent(actions)
        .setButtonText(t('common.archive'))
        .setTooltip(t('overview.archiveTooltip'))
        .onClick(safeAsync(() => this.plugin.setProjectArchived(project.filePath, true)))
    }
    new ButtonComponent(actions)
      .setButtonText(t('report.export'))
      .setTooltip(t('report.hint'))
      .onClick(() => openReport(this.plugin, project.filePath))
    new ButtonComponent(actions)
      .setButtonText(t('project.edit'))
      .onClick(safeAsync(() => this.plugin.router.openProjectEdit(project.filePath, this.leaf)))
    new ButtonComponent(actions)
      .setButtonText(t('project.openAsNote'))
      .onClick(safeAsync(() => this.plugin.openAsMarkdown(project.filePath, this.leaf)))
    new ButtonComponent(actions)
      .setButtonText(t('project.openTasks'))
      .setCta()
      .onClick(
        safeAsync(() => this.plugin.router.openScope(this.plugin.router.tasksScope(project.filePath), this.leaf))
      )
  }

  private renderMetrics(parent: HTMLElement, rollup: ProjectRollup, refs: ProjectRef[]): void {
    const now = today().toString()
    const upcoming = this.plugin.index.openTasksDue(refs, 7).filter(({ task }) => task.due >= now).length
    const stats: MetricStat[] = [
      {
        label: t('overview.tasks'),
        value: t('overview.doneOfTotal', { done: rollup.done, total: rollup.total }),
        sub: t('overview.done')
      },
      {
        label: t('overview.overdue'),
        value: String(rollup.overdue),
        sub: t('overview.pastDue'),
        alert: rollup.overdue > 0
      },
      { label: t('panel.dueSoon'), value: String(upcoming), sub: t('panel.dueSoonSub') },
      {
        label: t('overview.latestDue'),
        value: formatDateLong(rollup.latestDue) || '—',
        sub: t('panel.latestDueSub')
      }
    ]
    renderMetricStrip(parent, stats)
  }

  private renderDescription(parent: HTMLElement, project: Project): void {
    const section = renderCard(parent, t('common.description'))
    const body = section.createDiv('pm-overview-description')
    handleMarkdownLinks(body, { app: this.app, sourcePath: project.filePath, hoverParent: this })
    void this.hydrateDescription(project, body)
  }

  private async hydrateDescription(project: Project, host: HTMLElement): Promise<void> {
    await this.plugin.store.loadProjectBody(project)
    if (!host.isConnected) return
    host.empty()
    if (!project.description.trim()) {
      host.closest('.pm-card')?.remove()
      return
    }
    this.description.unload()
    this.description = new Component()
    this.description.load()
    await MarkdownRenderer.render(this.plugin.app, project.description, host, project.filePath, this.description)
  }

  /** A project without sub-projects shows its own days and deliverables. */
  private renderProgress(parent: HTMLElement, project: Project): void {
    const { plugin } = this
    const ref = plugin.index.projectRef(project.filePath)
    if (!ref) return
    const children = this.children(project)
    if (!children.length && !plugin.index.deliverablesOf(ref).length) return
    renderPlanRows(parent, {
      plugin,
      rows: (children.length ? children : [ref]).map((row) => ({ ref: row })),
      title: t(children.length ? 'plan.subProgress' : 'plan.projectProgress'),
      selected: children.length ? this.selected : ref.path,
      onSelect: (path) => {
        this.selected = path
        this.render()
      },
      openProject: (path, event) => plugin.router.openProjectOverview(path, clickTarget(event, this.leaf))
    })
  }

  private renderProperties(parent: HTMLElement, project: Project, tasks: Task[], rollup: ProjectRollup): void {
    const section = renderCard(parent, t('overview.properties'))
    const list = section.createDiv('pm-overview-props')
    const prop = (label: string, empty: boolean, fill: (value: HTMLElement) => void): void => {
      if (empty) return
      renderPropRow(list, label, () => {
        const value = createDiv('pm-prop-value')
        fill(value)
        return value
      })
    }

    const people = (value: HTMLElement, values: string[]): void => {
      for (const person of linkedRefs(this.app, values, project.filePath)) {
        const holder = value.createSpan({ cls: 'pm-overview-member' })
        const avatar = new Avatar(holder).setColor(person.color).setName(person.name).setSize('sm')
        if (person.unresolved) avatar.setUnresolved(true)
        if (person.onClick) avatar.onClick(person.onClick)
        holder.createSpan({ text: person.name })
      }
    }

    prop(t('project.members'), project.teamMembers.length === 0, (value) => {
      people(value, project.teamMembers)
    })

    const tags = collectAllTags(project.tasks)
    prop(t('taskForm.tags'), tags.length === 0, (value) => {
      for (const tag of tags.slice(0, MAX_TAGS)) renderTagChip(value, tag, this.plugin.settings.showTagColors)
      if (tags.length > MAX_TAGS) {
        value.createSpan({ cls: 'pm-overview-muted', text: `+${tags.length - MAX_TAGS}` })
      }
    })

    prop(t('overview.time'), !rollup.logged && !rollup.estimate, (value) => {
      renderTimeChip(value, rollup.logged, rollup.estimate)
    })

    const parentRef = this.plugin.index.parentOf(project.filePath)
    prop(t('project.parent'), !parentRef, (value) => {
      if (!parentRef) return
      const link = value.createSpan({ cls: 'pm-overview-crumb', text: parentRef.title })
      link.addEventListener(
        'click',
        safeAsync((e: MouseEvent) => this.plugin.router.openProjectOverview(parentRef.path, clickTarget(e, this.leaf)))
      )
    })

    const assignees = dedupePeople(tasks.flatMap((task) => task.assignees).filter(Boolean), personKeyer(this.app))
    prop(t('taskForm.assignees'), assignees.length === 0, (value) => {
      people(value, assignees)
    })

    const customFields = this.plugin.store.configFor(project).customFields
    if (customFields.length === 0) return
    const fields = renderCard(parent, t('settings.customFields.name'))
    const fieldList = fields.createDiv('pm-overview-props')
    for (const field of customFields) {
      renderPropRow(fieldList, field.name, () => {
        const value = createDiv('pm-prop-value')
        value.createSpan({ cls: 'pm-overview-muted', text: field.type })
        return value
      })
    }
  }
}
