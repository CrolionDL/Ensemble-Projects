import { clickTarget } from './PMViewRouter'
import { ItemView, type Menu, Scope, WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import {
  type ProjectGroupBy,
  type ProjectListField,
  type ProjectListItem,
  type ProjectListView,
  type ProjectProgress,
  type ProjectSortKey,
  allProjectItems,
  arrangeProjects,
  countProjectFilters,
  formatDateLong,
  isProjectQueryActive,
  makeDefaultProjectList,
  makeId,
  DEFAULT_PROJECT_LIST_FIELDS,
  PROJECT_LIST_FIELDS,
  placeHidden,
  projectProgress,
  projectTagCounts,
  readProjectFields,
  sameValue,
  t,
  tidyProjectFields,
  tn,
  today,
  withDefault,
  planStateLabel
} from '@dotpm/core'
import {
  ChipButton,
  EmptyState,
  openProjectFieldsPopover,
  openProjectFilterPopover,
  openSavedViewsPopover,
  openSearchPopover,
  openSortPopover,
  renderOptionRow,
  renderProjectFieldsPanel,
  renderProjectFilterPanel,
  renderSortPanel,
  renderMetricStrip,
  safeAsync,
  SearchBox,
  showMenuBelow,
  SplitButton,
  ViewHeader,
  type PlatformMenu,
  type ProjectFieldsProps,
  type ProjectFilterProps,
  type SearchBoxProps,
  type SortPopoverProps,
  type TuneSheetProps,
  type SortField,
  type TuneItem,
  SavedViewSlot,
  summarizeSort,
  syncSortButton
} from '@dotpm/ui'
import { openProjectCreate } from '#ui/ModalFactory'
import { NativeHeader, renderPageHeader } from '#ui/pageNav'
import { renderPageTabs } from '#ui/pageHead'
import type { ProjectRef } from '#store'
import { dueStat, nextMilestone, renderAttention, renderMilestones } from './panels'
import { openReport } from '#modals/ReportModal'
import { openSnapshot } from '#modals/SnapshotModal'
import { renderHeatmap } from './heatmap'
import { type OffPlan, offPlanStat, projectsIn, renderPlanStrip } from './planPanels'
import { projectListItems } from './ProjectListRenderer'
import { flatRows, projectGroupLabel, renderProjectTable } from './projectTable'
import { dressMenu, PluginMenu } from '#ui/PluginMenu'

export const PM_DASHBOARD_VIEW_TYPE = 'ensemble-dashboard'

const sortFields = (): SortField<ProjectSortKey>[] => [
  { id: 'title', label: t('columns.project') },
  { id: 'progress', label: t('columns.progress') },
  { id: 'due', label: t('columns.due') }
]

const groupLabel = (group: ProjectGroupBy): string =>
  ({ none: t('header.groupNone'), folder: t('header.groupFolder'), tag: t('header.groupTag') })[group]

/** Up to this many projects open their details at once when narrowed to. */
const FEW = 3

export class DashboardView extends ItemView {
  private plugin: PMPlugin
  private headerEl!: HTMLElement
  private native!: NativeHeader
  private bodyEl!: HTMLElement
  private topEl!: HTMLElement
  private toolsEl!: HTMLElement
  private top: ViewHeader | null = null
  private header: ViewHeader | null = null
  private searchBox: SearchBox | null = null
  private reloadDebounceTimer: number | null = null
  /** Search text lives as long as this view and is never saved. */
  private text = ''
  private collapsedGroups = new Set<string>()
  private viewSlot: SavedViewSlot | null = null
  private filterButton: ChipButton | null = null
  private archivedButton: ChipButton | null = null
  private sortButton: ChipButton | null = null
  private groupButton: ChipButton | null = null
  private fieldsButton: ChipButton | null = null
  private items: ProjectListItem[] = []
  private shown = 0
  /** The projects whose details are open. */
  private opened = new Set<string>()
  /** Narrows the projects to those off plan, keeping what was open before. */
  private only: { state: OffPlan; before: Set<string> } | null = null
  private emptyEl!: HTMLElement
  private pageEl!: HTMLElement
  private summaryEl!: HTMLElement
  private mainEl!: HTMLElement
  private restEl!: HTMLElement
  private sideEl!: HTMLElement

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.navigation = true
    this.scope = new Scope(this.app.scope)
    this.scope.register(['Mod'], 's', () => {
      if (!this.viewChanges().length) return true
      safeAsync(() => this.updateActiveView())()
      return false
    })
  }

  getViewType(): string {
    return PM_DASHBOARD_VIEW_TYPE
  }
  getDisplayText(): string {
    return t('dashboard.title')
  }
  getIcon(): string {
    return 'chart-gantt'
  }

  private get state() {
    return this.plugin.settings.projectList
  }

  /** Kept with the tab's history, so going back lands where the reader left off. */
  getEphemeralState(): Record<string, unknown> {
    return { ...super.getEphemeralState(), scroll: this.bodyEl.scrollTop, opened: [...this.opened] }
  }

  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state)
    const { scroll, opened } = (state ?? {}) as { scroll?: unknown; opened?: unknown }
    if (Array.isArray(opened) && opened.join() !== [...this.opened].join()) {
      this.opened = new Set(opened.filter((path) => typeof path === 'string'))
      this.renderList()
    }
    if (typeof scroll === 'number') this.bodyEl.scrollTop = scroll
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (source === 'more-options') dressMenu(menu)
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    const root = this.contentEl
    root.empty()
    root.addClass('pm-root')
    this.headerEl = root.createDiv('pm-vh-mount')
    this.topEl = this.headerEl.createDiv()
    this.native = new NativeHeader(this, this.plugin)
    this.bodyEl = root.createDiv('pm-content pm-project-list-container')
    this.emptyEl = this.bodyEl.createDiv()
    this.pageEl = this.bodyEl.createDiv()
    this.summaryEl = this.pageEl.createDiv()
    const grid = this.pageEl.createDiv('pm-page-grid')
    const main = grid.createDiv('pm-page-main')
    // Right over the list, the only thing it changes. It stays put while the rest is redrawn, focus and all.
    const list = main.createDiv('pm-list-block')
    this.toolsEl = list.createDiv('pm-list-tools')
    this.mainEl = list.createDiv()
    this.restEl = main.createDiv('pm-page-main')
    this.sideEl = grid.createDiv('pm-page-side')
    // An untouched list opens with the starred view.
    const starred = this.plugin.settings.projectListViews.find((view) => view.isDefault)
    if (starred && !this.state.activeViewId && sameValue(this.state, makeDefaultProjectList())) {
      this.applyView(starred)
      void this.plugin.saveSettings()
    }
    this.render()
    this.register(this.plugin.index.onChange(() => this.scheduleRender()))
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    if (this.reloadDebounceTimer !== null) {
      window.clearTimeout(this.reloadDebounceTimer)
      this.reloadDebounceTimer = null
    }
    this.top?.destroy()
    this.header?.destroy()
    this.top = this.header = null
    return Promise.resolve()
  }

  /** The index reports projects appearing, disappearing and changing their counts, wherever they live. */
  private scheduleRender(): void {
    if (this.reloadDebounceTimer !== null) window.clearTimeout(this.reloadDebounceTimer)
    this.reloadDebounceTimer = window.setTimeout(() => {
      this.reloadDebounceTimer = null
      this.renderList()
    }, 300)
  }

  render(): void {
    this.renderHeader()
    this.renderList()
  }

  private renderHeader(): void {
    this.top?.destroy()
    this.top = renderPageHeader(this.topEl, this.native, {
      icon: 'library',
      title: t('dashboard.title'),
      above: [],
      tabs: (top) => renderPageTabs(top, this.plugin, { path: null, active: 'overview', leaf: this.leaf }),
      actions: (top) => this.renderActions(top.actions)
    })
    this.header?.destroy()
    const header = new ViewHeader(this.toolsEl)
    this.header = header
    header.el.addClass('pm-vh--tools')
    this.renderViewSlot(header.view)
    this.renderQuerySlot(header.query)
    header
      .setTuneItems(() => this.tuneItems())
      .setTuneSheet(() => this.tuneSheet())
      .setMoreMenu((menu) => this.fillMoreMenu(menu))
    new SplitButton(header.actions)
      .setIcon('plus')
      .setLabel(t('header.newProject'))
      .onClick(() => openProjectCreate(this.plugin))
  }

  private renderActions(parent: HTMLElement): void {
    const { count } = this.plugin.updateDraft
    new ChipButton(parent)
      .setIcon('clipboard-pen')
      .setLabel(t('update.title'))
      .setAriaLabel(t('update.title'))
      .setTooltip(count ? tn('update.unsaved', count) : t('update.titleHint'))
      .setBadge(count)
      .onClick(safeAsync((event: MouseEvent) => this.plugin.router.openWeeklyUpdate(clickTarget(event, this.leaf))))
    new ChipButton(parent)
      .setIcon('camera')
      .setLabel(t('snapshot.save'))
      .setAriaLabel(t('snapshot.save'))
      .setTooltip(t('snapshot.hint'))
      .onClick(() => openSnapshot(this.plugin))
    new ChipButton(parent)
      .setIcon('file-output')
      .setLabel(t('report.export'))
      .setAriaLabel(t('report.export'))
      .setTooltip(t('report.hint'))
      .onClick(() => openReport(this.plugin))
  }

  private renderViewSlot(parent: HTMLElement): void {
    this.viewSlot = new SavedViewSlot(parent, {
      onOpen: (anchor) => this.openSavedViews(anchor),
      onSave: safeAsync(() => this.updateActiveView())
    })
  }

  private renderQuerySlot(parent: HTMLElement): void {
    this.searchBox = new SearchBox(parent, this.searchProps())
    const filter = new ChipButton(parent).setIcon('list-filter').setLabel(t('header.filter'))
    filter.setAriaLabel(t('header.filter')).onClick(() => this.openFilter(filter.el))
    this.filterButton = filter
    this.archivedButton = new ChipButton(parent).setLabel(t('common.archived')).onClick(() => this.toggleArchived())
    const sort = new ChipButton(parent).setAriaLabel(t('header.sort'))
    sort.onClick(() => this.openSort(sort.el))
    this.sortButton = sort
    const group = new ChipButton(parent).setIcon('group').setAriaLabel(t('header.groupBy'))
    group.onClick(() => this.openGroupMenu(group.el))
    this.groupButton = group
    const fields = new ChipButton(parent).setIcon('columns-3').setLabel(t('header.fields'))
    fields.setAriaLabel(t('header.fields')).onClick(() => this.openFields(fields.el))
    this.fieldsButton = fields
  }

  private shownFields(): ProjectListField[] {
    return readProjectFields(this.state.fields)
  }

  private setFields(fields: ProjectListField[] | undefined): void {
    const tidy = tidyProjectFields(fields)
    if (tidy) this.state.fields = tidy
    else delete this.state.fields
  }

  private openFields(anchor: HTMLElement): void {
    openProjectFieldsPopover(anchor, this.fieldsProps())
  }

  private fieldsProps(after?: () => void): ProjectFieldsProps {
    return {
      shown: this.shownFields(),
      order: this.state.fieldOrder,
      onChange: (shown, order) => {
        this.setFields(shown)
        if (sameValue(order, placeHidden(PROJECT_LIST_FIELDS, shown))) delete this.state.fieldOrder
        else this.state.fieldOrder = order
        this.changed()
        after?.()
      }
    }
  }

  private searchProps(): SearchBoxProps {
    return {
      value: this.text,
      label: t('header.search'),
      placeholder: t('header.search'),
      clearLabel: t('common.clear'),
      onChange: (value) => {
        this.text = value
        this.renderList()
      }
    }
  }

  private openFilter(anchor: HTMLElement): void {
    openProjectFilterPopover(anchor, this.filterProps())
  }

  private filterProps(after?: () => void): ProjectFilterProps {
    const all = allProjectItems(this.items)
    const progress: Record<ProjectProgress, number> = { 'not-started': 0, 'in-progress': 0, complete: 0 }
    for (const item of all) progress[projectProgress(item)]++
    return {
      filter: this.state.filter,
      progress,
      tags: projectTagCounts(this.items),
      onChange: () => {
        this.changed()
        after?.()
      }
    }
  }

  private toggleArchived(): void {
    safeAsync(async () => {
      this.plugin.settings.showArchivedProjects = !this.plugin.settings.showArchivedProjects
      await this.plugin.saveSettings()
      this.renderList()
    })()
  }

  private openSort(anchor: HTMLElement): void {
    openSortPopover(anchor, this.sortProps())
  }

  private sortProps(after?: () => void): SortPopoverProps<ProjectSortKey> {
    const sorted = (): void => {
      this.changed()
      after?.()
    }
    return {
      fields: sortFields(),
      sort: this.state.sort,
      onChange: sorted,
      onReset: () => {
        const { sort } = this.state
        sort.splice(0, sort.length, ...structuredClone(this.activeView()?.sort ?? []))
        sorted()
      }
    }
  }

  /** The phone's sheet: Filter, Sort and Group, and how many projects they leave. */
  private tuneSheet(): TuneSheetProps {
    return {
      tabs: [
        {
          id: 'filter',
          label: t('header.filter'),
          badge: () => countProjectFilters(this.state.filter),
          render: (parent, changed) =>
            renderProjectFilterPanel(parent, { ...this.filterProps(changed), showClear: false })
        },
        {
          id: 'sort',
          label: t('header.sort'),
          render: (parent, changed) => renderSortPanel(parent, this.sortProps(changed))
        },
        {
          id: 'group',
          label: t('header.group'),
          render: (parent, changed) => {
            const draw = (): void => {
              parent.empty()
              const list = parent.createDiv('pm-pop-list')
              for (const option of ['none', 'folder', 'tag'] as const) {
                renderOptionRow(list, {
                  label: groupLabel(option),
                  selected: this.state.group === option,
                  onPick: () => {
                    this.state.group = option
                    this.changed()
                    draw()
                    changed()
                  }
                })
              }
            }
            draw()
          }
        },
        {
          id: 'fields',
          label: t('header.fields'),
          render: (parent, changed) => renderProjectFieldsPanel(parent, this.fieldsProps(changed))
        }
      ],
      clear: {
        label: t('filter.clearAll'),
        canClear: () => countProjectFilters(this.state.filter) > 0,
        onClear: () => {
          this.state.filter = {}
          this.changed()
        }
      },
      doneLabel: () => tn('header.showProjects', this.shown)
    }
  }

  /** The phone's "More" menu: the Archived toggle, which the header has no room for. */
  private fillMoreMenu(menu: PlatformMenu): void {
    menu.addItem((item) =>
      item
        .setTitle(t('common.archived'))
        .setIcon('archive')
        .setChecked(this.plugin.settings.showArchivedProjects)
        .onClick(() => this.toggleArchived())
    )
  }

  private openGroupMenu(anchor: HTMLElement): void {
    const menu = new PluginMenu()
    for (const option of ['none', 'folder', 'tag'] as const) {
      menu.addItem((item) =>
        item
          .setTitle(groupLabel(option))
          .setChecked(this.state.group === option)
          .onClick(() => {
            this.state.group = option
            this.changed()
          })
      )
    }
    showMenuBelow(menu, anchor)
  }

  /** The query controls as the Tune button lists them in a narrow header. */
  private tuneItems(): TuneItem[][] {
    const { settings, index } = this.plugin
    const filters = countProjectFilters(this.state.filter)
    const sort = summarizeSort(sortFields(), this.state.sort)
    const items: TuneItem[] = [
      {
        icon: 'search',
        label: t('header.search'),
        state: this.text.trim(),
        onOpen: (anchor) => openSearchPopover(anchor, this.searchProps())
      },
      {
        icon: 'list-filter',
        label: t('header.filter'),
        state: filters ? String(filters) : '',
        onOpen: (anchor) => this.openFilter(anchor)
      }
    ]
    if (index.projectRefs(true).length > index.projectRefs().length || settings.showArchivedProjects) {
      items.push({
        icon: settings.showArchivedProjects ? 'eye' : 'eye-off',
        label: t('common.archived'),
        state: settings.showArchivedProjects ? t('filter.included') : '',
        onOpen: () => this.toggleArchived()
      })
    }
    items.push(
      {
        icon: 'arrow-down-up',
        label: t('header.sort'),
        state: sort ? `${sort.label} ${sort.more}`.trim() : '',
        onOpen: (anchor) => this.openSort(anchor)
      },
      {
        icon: 'group',
        label: t('header.groupBy'),
        state: groupLabel(this.state.group),
        onOpen: (anchor) => this.openGroupMenu(anchor)
      },
      {
        icon: 'columns-3',
        label: t('header.fields'),
        state: this.hiddenFieldsLabel(),
        onOpen: (anchor) => this.openFields(anchor)
      }
    )
    return [items]
  }

  /** The list changed shape: redraw it and keep the change. */
  private changed(): void {
    this.renderList()
    void this.plugin.saveSettings()
  }

  private renderList(): void {
    const { plugin } = this
    this.items = projectListItems(plugin)
    const { groups, shown, total } = arrangeProjects(this.items, this.state, this.text, (path) =>
      plugin.isProjectCollapsed(path)
    )
    this.shown = shown
    this.syncHeader(shown, total)
    const { scrollTop } = this.bodyEl
    for (const el of [this.emptyEl, this.summaryEl, this.mainEl, this.restEl, this.sideEl]) el.empty()
    this.pageEl.toggleClass('pm-hidden', total === 0)
    if (total === 0) {
      this.renderNothing()
      return
    }
    const roots = plugin.index.rootRefs()
    const refs = roots.flatMap((ref) => [ref, ...plugin.index.descendantRefs(ref.path)])
    const [only] = roots.length === 1 ? roots : []
    const searched = isProjectQueryActive(this.state.filter, this.text)
    if (searched) this.only = null
    // Everything but the list goes by all projects, which has to be said once the list doesn't.
    const scope = searched || this.only ? t('header.allProjects') : ''
    if (scope) this.summaryEl.createDiv({ cls: 'pm-scope-note', text: scope })
    if (only) renderPlanStrip(this.summaryEl, plugin, only, [], undefined, (state) => this.showOnly(state))
    this.renderSummary(refs, !only)
    this.renderProjects(groups, refs, !only, searched ? t('list.matches', { shown, total }) : '')
    const heat = roots.flatMap((root) => [
      { ref: root, level: 'head' as const },
      ...plugin.index.childRefs(root.path).map((ref) => ({ ref, level: 'child' as const }))
    ])
    renderHeatmap(this.restEl, plugin, heat, this.leaf, { scope, redraw: () => this.renderList() })
    renderMilestones(this.restEl, plugin, refs, scope)
    renderAttention(this.sideEl, plugin, refs, scope)
    this.bodyEl.scrollTop = scrollTop
  }

  /** The projects in one state, opened where they are few, or the whole list again. */
  private showOnly(state: OffPlan | null): void {
    const { index } = this.plugin
    const before = this.only?.before ?? this.opened
    this.only = state && { state, before }
    const found = state ? projectsIn(this.plugin, index.projectRefs(), state).map((ref) => ref.path) : []
    this.opened = state ? new Set(found.length <= FEW ? found : []) : before
    if (state && isProjectQueryActive(this.state.filter, this.text)) {
      this.state.filter = {}
      this.text = ''
      void this.plugin.saveSettings()
    }
    this.renderList()
    if (state) this.toolsEl.scrollIntoView({ block: 'nearest' })
  }

  private renderProjects(
    groups: ReturnType<typeof arrangeProjects>['groups'],
    refs: ProjectRef[],
    noteByDate: boolean,
    matches: string
  ): void {
    const { plugin } = this
    const main = this.mainEl
    const { only } = this
    const found = only ? projectsIn(plugin, refs, only.state) : []
    if (only && !found.length) {
      // The last of them was put right.
      this.opened = only.before
      this.only = null
    }
    if (!groups.length) {
      new EmptyState(main)
        .setIcon('search-x')
        .setTitle(t('list.noMatch'))
        .setAction(t('filter.clearAllFilters'), () => this.clearQuery())
      return
    }
    renderProjectTable(main, {
      plugin,
      title: t('plan.projectProgress'),
      noteByDate,
      narrowed: this.only
        ? {
            label: t('plan.onlyState', { state: planStateLabel(this.only.state) }),
            onClear: () => this.showOnly(null)
          }
        : matches
          ? { label: matches, onClear: () => this.clearQuery() }
          : undefined,
      fields: this.shownFields(),
      groups: this.only
        ? [{ rows: flatRows(found) }]
        : groups.map(({ key, rows, count }) => ({
            rows: rows.flatMap(({ item, ...row }) => {
              const ref = plugin.index.projectRef(item.path)
              return ref ? [{ ...row, ref }] : []
            }),
            ...(key !== null && {
              heading: {
                label: projectGroupLabel(this.state.group, key),
                count,
                collapsed: this.collapsedGroups.has(key),
                onToggle: () => {
                  if (!this.collapsedGroups.delete(key)) this.collapsedGroups.add(key)
                  this.renderList()
                }
              }
            })
          })),
      opened: this.opened,
      onOpen: (path, open) => {
        if (open) this.opened.add(path)
        else this.opened.delete(path)
        this.renderList()
      },
      onFoldAll: (fold) => {
        const visible = groups.flatMap(({ key, rows }) => (key !== null && this.collapsedGroups.has(key) ? [] : rows))
        const open = visible.filter((row) => row.collapsible && row.childCount > 0 && !row.collapsed)
        if (fold && visible.some(({ item }) => this.opened.has(item.path))) {
          this.opened.clear()
          this.renderList()
          return
        }
        if (fold && open.length) {
          const deepest = Math.max(...open.map((row) => row.depth))
          const paths = open.filter((row) => row.depth === deepest).map(({ item }) => item.path)
          void plugin.setCollapsed('collapsedProjects', paths, true)
          this.renderList()
          return
        }
        const parents = refs.filter((ref) => plugin.index.childRefs(ref.path).length).map((ref) => ref.path)
        const headings = groups.flatMap(({ key }) => (key === null ? [] : [key]))
        this.opened.clear()
        // Side by side, with nothing under them, projects have only their details to open.
        if (
          !fold &&
          !headings.length &&
          !groups.some(({ rows }) => rows.some((row) => row.collapsible && row.childCount > 0))
        ) {
          for (const { rows } of groups) for (const { item } of rows) this.opened.add(item.path)
        }
        this.collapsedGroups = new Set(fold ? headings : [])
        if (!fold) void plugin.setCollapsed('collapsedProjects', parents, false)
        this.renderList()
      },
      onHide: (field) => {
        this.setFields(this.shownFields().filter((other) => other !== field))
        this.changed()
      },
      openProject: (path, event) => plugin.router.openProjectLink(path, clickTarget(event, this.leaf)),
      redraw: () => this.renderList()
    })
  }

  private clearQuery(): void {
    this.state.filter = {}
    this.text = ''
    this.renderHeader()
    this.changed()
  }

  /** The live projects as a whole, whatever the list below is filtered to. */
  private renderSummary(refs: ProjectRef[], states: boolean): void {
    const { index } = this.plugin
    const totals = refs.map((ref) => index.summary(ref))
    const sum = (key: 'done' | 'total'): number => totals.reduce((acc, entry) => acc + entry[key], 0)
    const latest = index.rootRefs().reduce((last, ref) => {
      const finish = index.finishOf(ref)
      return finish > last ? finish : last
    }, '')
    const now = today().toString()
    const due = index.openTasksDue(refs, 7)
    const { next, late } = nextMilestone(this.plugin, refs)
    const offPlan = states ? offPlanStat(this.plugin, refs, (state) => this.showOnly(state)) : null
    renderMetricStrip(this.summaryEl, [
      ...(offPlan ? [offPlan] : []),
      { label: t('overview.tasks'), value: `${sum('done')}/${sum('total')}`, sub: t('overview.done') },
      dueStat(
        this.plugin,
        t('overview.overdue'),
        t('overview.pastDue'),
        due.filter(({ task }) => task.due < now),
        true
      ),
      dueStat(
        this.plugin,
        t('panel.dueSoon'),
        t('panel.dueSoonSub'),
        due.filter(({ task }) => task.due >= now)
      ),
      {
        label: t('panel.nextMilestone'),
        value: next?.title ?? '—',
        sub:
          [next && formatDateLong(next.due), late && tn('panel.milestonesLate', late)].filter(Boolean).join(' · ') ||
          t('overview.noMilestones')
      },
      { label: t('overview.latestDue'), value: formatDateLong(latest) || '—', sub: t('panel.latestDueSub') }
    ])
  }

  private renderNothing(): void {
    const { index } = this.plugin
    const state = new EmptyState(this.emptyEl).setIcon('folder-kanban')
    if (!index.ready) {
      state.setTitle(t('list.looking'))
      return
    }
    if (index.projectRefs(true).length) {
      state.setTitle(t('list.allArchived')).setBody(t('list.allArchivedBody'))
      return
    }
    state
      .setTitle(t('list.empty'))
      .setBody(t('list.emptyBody'))
      .setAction(t('header.newProject'), () => openProjectCreate(this.plugin))
  }

  private syncHeader(shown: number, total: number): void {
    const { settings, index } = this.plugin
    const active = this.activeView()
    this.viewSlot?.sync({
      name: active?.name ?? t('header.allProjects'),
      saved: !!active,
      dirty: this.viewChanges().length > 0,
      count: isProjectQueryActive(this.state.filter, this.text)
        ? t('header.shownOf', { shown, total })
        : tn('count.projects', total)
    })
    const filters = countProjectFilters(this.state.filter)
    this.filterButton?.setBadge(filters).setActive(filters > 0)
    this.searchBox?.setValue(this.text)
    this.header?.tune.setBadge(filters).setActive(isProjectQueryActive(this.state.filter, this.text))
    const hasArchived = index.projectRefs(true).length > index.projectRefs().length
    this.archivedButton?.setActive(settings.showArchivedProjects)
    this.archivedButton?.el.toggleClass('pm-hidden', !hasArchived && !settings.showArchivedProjects)
    if (this.sortButton) syncSortButton(this.sortButton, summarizeSort(sortFields(), this.state.sort))
    const grouped = this.state.group !== 'none'
    this.groupButton?.setLabel(grouped ? groupLabel(this.state.group) : t('header.group')).setActive(grouped)
    this.fieldsButton?.setDetail(this.hiddenFieldsLabel()).setActive(this.state.fields !== undefined)
    this.header?.fit()
  }

  /** "2 hidden" while columns are hidden, or nothing. */
  private hiddenFieldsLabel(): string {
    const shown = this.shownFields()
    const hidden = DEFAULT_PROJECT_LIST_FIELDS.filter((field) => !shown.includes(field)).length
    return hidden ? tn('header.hiddenCount', hidden) : ''
  }

  private activeView(): ProjectListView | undefined {
    return this.plugin.settings.projectListViews.find((view) => view.id === this.state.activeViewId)
  }

  /** What differs from the active saved view, as the reader would name it. */
  private viewChanges(): string[] {
    const active = this.activeView()
    if (!active) return []
    const changes: string[] = []
    if (!sameValue(active.filter, this.state.filter)) changes.push(t('header.changedFilter'))
    if (!sameValue(active.sort, this.state.sort)) changes.push(t('header.changedSort'))
    if (active.group !== this.state.group) changes.push(t('header.changedGroup'))
    if (active.fields && !sameValue(readProjectFields(active.fields), this.shownFields())) {
      changes.push(t('header.changedFields'))
    }
    if (active.showArchived !== this.plugin.settings.showArchivedProjects) changes.push(t('header.changedArchived'))
    return changes
  }

  private applyView(view: ProjectListView): void {
    this.state.filter = structuredClone(view.filter)
    this.state.sort = structuredClone(view.sort)
    this.state.group = view.group
    if (view.fields) this.setFields(readProjectFields(view.fields))
    this.state.activeViewId = view.id
    this.plugin.settings.showArchivedProjects = view.showArchived
  }

  private snapshot(id: string, name: string): ProjectListView {
    return {
      id,
      name,
      filter: structuredClone(this.state.filter),
      sort: structuredClone(this.state.sort),
      group: this.state.group,
      fields: this.shownFields(),
      showArchived: this.plugin.settings.showArchivedProjects
    }
  }

  private async persistViews(views: ProjectListView[]): Promise<void> {
    this.plugin.settings.projectListViews = views
    await this.plugin.saveSettings()
    this.renderList()
  }

  private async updateActiveView(): Promise<void> {
    const active = this.activeView()
    if (!active) return
    const views = this.plugin.settings.projectListViews.map((view) =>
      view.id === active.id ? { ...this.snapshot(active.id, active.name), isDefault: active.isDefault } : view
    )
    await this.persistViews(views)
  }

  private openSavedViews(anchor: HTMLElement): void {
    const views = this.plugin.settings.projectListViews
    openSavedViewsPopover(anchor, {
      views: views.map((view) => ({ id: view.id, name: view.name, isDefault: view.isDefault })),
      activeId: this.state.activeViewId,
      changes: this.viewChanges(),
      canSave: !sameValue({ ...this.state, activeViewId: null }, makeDefaultProjectList()),
      storageNote: t('header.storedInSettings'),
      builtInName: t('header.allProjects'),
      onSelect: (id) => {
        const view = views.find((v) => v.id === id)
        if (view) this.applyView(view)
        else {
          this.plugin.settings.projectList = makeDefaultProjectList()
          this.plugin.settings.showArchivedProjects = false
        }
        this.text = ''
        this.renderHeader()
        this.changed()
      },
      onSave: async (name, isDefault) => {
        const view = { ...this.snapshot(makeId(), name), ...(isDefault ? { isDefault: true } : {}) }
        const rest = isDefault ? withDefault(views, null) : views
        this.state.activeViewId = view.id
        await this.persistViews([...rest, view])
      },
      onUpdate: () => this.updateActiveView(),
      onRevert: () => {
        const active = this.activeView()
        if (active) this.applyView(active)
        this.changed()
      },
      onRename: (id, name) => this.persistViews(views.map((v) => (v.id === id ? { ...v, name } : v))),
      onDelete: async (id) => {
        if (this.state.activeViewId === id) this.state.activeViewId = null
        await this.persistViews(views.filter((v) => v.id !== id))
      },
      onReorder: (ids) => this.persistViews(ids.flatMap((id) => views.find((v) => v.id === id) ?? [])),
      onSetDefault: (id) => this.persistViews(withDefault(views, id))
    })
  }
}
