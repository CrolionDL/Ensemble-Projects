import type { ViewStateResult } from 'obsidian'
import { ItemView, Menu, Platform, Scope, WorkspaceLeaf } from 'obsidian'
import { MILESTONE_ICON } from '#ui/icons'
import { openMilestonesPopover } from '#ui/milestonesPopover'
import { MILESTONE_ROWS, type MilestoneShow, isDivider } from './milestones'
import type PMPlugin from '#main'
import { openWorkCalendar } from '#modals/WorkCalendarModal'
import { addTabPageItems, refreshTabTitle } from '#ui/tab'
import {
  type ExportMode,
  VIEW_MODES,
  type Task,
  type GanttGranularity,
  type MilestoneMode,
  type MilestoneModes,
  type NonWorkingDays,
  MAX_SORT_RULES,
  milestoneChoices,
  milestoneLinesFit,
  isDatedView,
  milestoneMode,
  parentMilestoneMode,
  type Project,
  type SavedView,
  type ResolvedProjectConfig,
  type SortRule,
  type GroupState,
  type TaskQuery,
  type ViewFields,
  type ViewMode,
  flattenTasks,
  shownFields,
  ownFields,
  withDefault,
  tidyFields,
  type CustomFieldDef,
  GANTT_GRANULARITIES,
  bestConditionToDrop,
  countActiveFilters,
  filterFieldLabel,
  applyTaskFilterPromote,
  isQueryActive,
  makeDefaultFilter,
  makeDefaultGroup,
  makeDefaultSort,
  sameValue,
  viewDifferences,
  makeId,
  matchesQuery,
  t,
  tn
} from '@dotpm/core'
import {
  addedPaths,
  ALL_PROJECTS,
  personKeyer,
  ProjectScope,
  projectSetKey,
  rememberProjectSet,
  shownPaths,
  type ProjectRef,
  resolveScopePaths,
  scopeKey,
  type ScopeSpec
} from '#store'
import {
  boardCandidates,
  splitMilestones,
  boardColumns,
  boardField,
  ChipButton,
  clampZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  openNonWorkingDaysPopover,
  Stepper,
  stepZoom,
  EmptyState,
  groupableFields,
  openFieldsPopover,
  openGroupPopover,
  type BoardColumn,
  IconButton,
  openProjectAdder,
  type AdderProject,
  type ProjectAdderProps,
  openSavedViewsPopover,
  openSearchPopover,
  openSortPopover,
  renderFieldsPanel,
  openFilterPopover,
  renderFilterPanel,
  renderGroupPanel,
  renderSortPanel,
  NO_GROUPS,
  headGanttGroups,
  layoutRows,
  tableGroupField,
  tableGroupFields,
  safeAsync,
  SearchBox,
  showMenuBelow,
  SplitButton,
  ViewHeader,
  type FieldsPopoverProps,
  type FilterSetup,
  type GroupPopoverProps,
  type PlatformMenu,
  type SearchBoxProps,
  type SheetTab,
  type SortPopoverProps,
  type TuneSheetProps,
  type SortField,
  type StepperProps,
  type TuneItem,
  SavedViewSlot,
  summarizeSort,
  syncSortButton,
  type SortSummary
} from '@dotpm/ui'
import type { SubView, ViewOption } from './SubView'
import { TableView } from './table/TableView'
import type { ExportViewState } from '../export/snapshot'
import { GanttView } from './gantt/GanttView'
import { KanbanView } from './KanbanView'
import { CalendarView } from './CalendarView'
import { MatrixView } from './MatrixView'
import { NativeHeader, crumbsAbove, homeCrumb, projectSiblings, renderPageHeader, siblingPicker } from '#ui/pageNav'
import { PAGE_ICONS, renderPageTabs, renderProjectActions } from '#ui/pageHead'
import { exportViewAsHtml } from '../export/exportView'
import { anyCollapsed, collapsedTaskIds, foldRows, innermostOpen, openAll } from './collapse'
import { projectGroups } from './projectGroups'
import { dressMenu, PluginMenu } from '#ui/PluginMenu'
import { openAddTask } from './addTask'

export const PM_PROJECT_VIEW_TYPE = 'ensemble-project'

/** Added projects named beside the button; past this the rest are counted. */
const MAX_ADDED_CHIPS = 3

interface ProjectViewState {
  scope?: ScopeSpec
  /** How a project view was addressed before scopes; still accepted from saved layouts. */
  filePath?: string
  mode?: ViewMode
  [key: string]: unknown
}

/** Whether the mode has a sort and groups. In the calendar and the quadrants, places say it all. */
const isArranged = (mode: ViewMode): mode is ExportMode => mode !== 'calendar' && mode !== 'matrix'
const granularityLabel = (granularity: GanttGranularity): string => t(`granularity.${granularity}`)

function ends(list: { label: string }[]): [string, string] | undefined {
  return list.length ? [list[0].label, list[list.length - 1].label] : undefined
}

const sortFields = (config?: ResolvedProjectConfig): SortField[] => [
  { id: 'title', label: t('columns.task') },
  { id: 'status', label: t('columns.status'), ends: config && ends(config.statuses) },
  { id: 'priority', label: t('columns.priority'), ends: config && ends(config.priorities) },
  { id: 'assignees', label: t('columns.assignees') },
  { id: 'start', label: t('taskForm.start') },
  { id: 'due', label: t('columns.due') },
  { id: 'progress', label: t('columns.progress') }
]

function specOf(state: ProjectViewState): ScopeSpec | null {
  if (state.scope) return state.scope
  if (state.filePath) return { kind: 'project', path: state.filePath }
  return null
}

export class ProjectView extends ItemView {
  plugin: PMPlugin
  projectScope: ProjectScope | null = null
  private spec: ScopeSpec | null = null
  /** The mode this view was asked to open in, until the projects are loaded. */
  private openMode: ViewMode | null = null
  currentView: ViewMode
  /** The saved filter plus the search text, which lasts until the view moves to another scope. */
  query: TaskQuery = { filter: makeDefaultFilter(), text: '' }
  activeSavedViewId: string | null = null
  sort: SortRule[] = makeDefaultSort()
  /** The timeline's own, which starts out as the stored order rather than by status. */
  private ganttSort: SortRule[] = []
  group: GroupState = makeDefaultGroup()
  fields: ViewFields = {}
  /** The default fields as they were taken over, to tell what was changed here from what was set there. */
  private defaultFields: ViewFields = {}
  nonWorkingDays: NonWorkingDays = {}
  /** What was picked here for each mode; the settings decide for the rest. */
  milestones: MilestoneModes = {}
  /** How the view now on the page shows them, to tell when the settings changed that. */
  private drawnMilestones: MilestoneShow = MILESTONE_ROWS
  /** Percent of the scale's day width. Kept per device, not in the view. */
  zoom = 100
  granularity: GanttGranularity
  private subview: SubView | null = null
  /** Holds the two rows: where this is with the tabs, and the tools. */
  private headerEl!: HTMLElement
  private topEl!: HTMLElement
  private toolsEl!: HTMLElement
  private top: ViewHeader | null = null
  /** What the top row was drawn from. */
  private topDrawn = ''
  private setsButton: ChipButton | null = null
  private addedEl: HTMLElement | null = null
  private noneTicked = false
  private native!: NativeHeader
  private bodyEl!: HTMLElement
  private emptyEl!: HTMLElement
  private header: ViewHeader | null = null
  private searchBox: SearchBox | null = null
  private viewSlot: SavedViewSlot | null = null
  private filterButton: ChipButton | null = null
  private sortButton: ChipButton | null = null
  private groupButton: ChipButton | null = null
  private fieldsButton: ChipButton | null = null
  private zoomStepper: Stepper | null = null
  private daysButton: ChipButton | null = null
  private milestonesButton: ChipButton | null = null
  private keyScope: Scope
  private pendingRefresh: Promise<void> | null = null
  /** Whether the fold button now offers to open everything. */
  private foldShown = false
  private initialized = false
  /** Set once the default view mode is applied, so reloads don't undo a mode switch. */
  private defaultViewAppliedFor: string | null = null
  /**
   * The paths the current load covers, claimed before it starts. Loading a project can
   * write to it, and that write comes back as an index change, so comparing against the
   * projects already in hand would reload on top of a load that has not finished.
   */
  private loadedPaths: string[] = []
  /** The project above when the current load began, whose milestones can be shown too. */
  private loadedParent: string | null = null

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.currentView = plugin.settings.defaultView
    this.granularity = plugin.settings.ganttGranularity
    this.navigation = true
    this.keyScope = new Scope(this.app.scope)
    this.scope = this.keyScope
    this.keyScope.register(['Mod'], 's', () => {
      if (!this.viewChanges().length) return true
      safeAsync(() => this.updateActiveView())()
      return false
    })
  }

  getViewType(): string {
    return PM_PROJECT_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.projectScope?.label() ?? t('common.project')
  }

  /** The mode, filter, sort and scale a reader of an export starts from. A page has no calendar or quadrants. */
  exportState(): ExportViewState {
    return {
      mode: isArranged(this.currentView) ? this.currentView : 'table',
      filter: structuredClone(this.query.filter),
      sort: structuredClone(this.sort),
      ganttSort: structuredClone(this.ganttSort),
      group: structuredClone(this.group),
      fields: structuredClone(this.fields),
      ganttGranularity: this.granularity,
      nonWorkingDays: structuredClone(this.nonWorkingDays),
      milestones: { ...this.plugin.settings.defaultMilestones, ...this.milestones }
    }
  }
  exportsAsTable(): boolean {
    return !isArranged(this.currentView)
  }
  getIcon(): string {
    return 'chart-gantt'
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (source === 'more-options') dressMenu(menu)
    const scope = this.projectScope
    const primary = scope?.primary
    if (!scope || !primary) return
    if (this.about()) addTabPageItems(menu, this.plugin, this.leaf, primary.filePath, ['note', 'edit'])
    menu.addItem((item) =>
      item
        .setSection('action')
        .setTitle(t('commands.exportViewHtml'))
        .setIcon('file-output')
        .onClick(
          safeAsync(async () => {
            await exportViewAsHtml(this.plugin, this)
          })
        )
    )
  }

  /** The project a command should act on: the only one, or the group's primary. */
  get project(): Project | null {
    return this.projectScope?.primary ?? null
  }

  async setState(state: ProjectViewState, result: ViewStateResult): Promise<void> {
    const spec = specOf(state)
    const mode = VIEW_MODES.find((entry) => entry === state.mode) ?? null
    if (spec && (!this.spec || scopeKey(this.spec) !== scopeKey(spec))) {
      result.history = true
      this.spec = spec
      this.openMode = mode
      this.query.text = ''
      await this.loadScope()
    } else {
      if (this.spec && !this.isLoaded(this.spec)) await this.loadScope()
      if (mode && this.projectScope?.primary) this.switchMode(mode)
    }
    await super.setState(state, result)
  }

  getState(): ProjectViewState {
    return {
      scope: this.spec ?? undefined,
      filePath: this.projectScope?.primary?.filePath,
      mode: this.currentView
    }
  }

  onOpen(): Promise<void> {
    // Setup only. setState is the sole loader; this just guarantees the scaffold and
    // listeners exist for hosts that open the view without it.
    this.ensureInitialized()
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.subview?.destroy?.()
    this.subview = null
    this.top?.destroy()
    this.header?.destroy()
    this.top = this.header = null
    return Promise.resolve()
  }

  // Pane Relief and Hover Editor restore a deferred leaf via setState without ever
  // calling onOpen, so the one-time setup runs from whichever fires first.
  private ensureInitialized(): void {
    if (this.initialized) return
    this.initialized = true

    this.containerEl.addClass('pm-view')
    const root = this.contentEl
    root.empty()
    root.addClass('pm-root')
    this.headerEl = root.createDiv('pm-vh-mount')
    this.topEl = this.headerEl.createDiv()
    this.toolsEl = this.headerEl.createDiv()
    this.native = new NativeHeader(this, this.plugin)
    this.bodyEl = root.createDiv('pm-content')
    this.emptyEl = root.createDiv('pm-filter-empty pm-hidden')

    this.register(
      this.plugin.store.onProjectChanged((path) => {
        if (this.scopeDependsOn(path)) this.redraw()
      })
    )
    this.register(this.plugin.index.onNoteColorChange(() => this.redraw()))
    // A scope changes when a project joins or leaves it, which for a single-project scope
    // includes the project appearing once the index has caught up with the vault.
    this.register(
      this.plugin.index.onChange(() => {
        if (!this.spec) return
        if (this.isLoaded(this.spec)) this.renderTop()
        else void this.loadScope()
      })
    )
  }

  /** The project the page is about, or null on a page of several projects alike. */
  private about(): ProjectRef | null {
    const { spec } = this
    if (spec?.kind !== 'project' && spec?.kind !== 'subtree') return null
    return this.plugin.index.projectRef(spec.path) ?? null
  }

  private paths(spec: ScopeSpec): string[] {
    return shownPaths(spec, this.plugin.settings, this.plugin.index)
  }

  private parentPath(): string | null {
    const about = this.about()
    return (about && this.plugin.index.parentOf(about.path)?.path) ?? null
  }

  private isLoaded(spec: ScopeSpec): boolean {
    return sameValue(this.paths(spec), this.loadedPaths) && this.parentPath() === this.loadedParent
  }

  /** Reads the projects of a scope and, for its milestones, the one above. */
  private async readScope(spec: ScopeSpec, paths: string[]): Promise<ProjectScope> {
    const { store } = this.plugin
    this.loadedPaths = paths
    this.loadedParent = this.parentPath()
    const [projects, parent] = await Promise.all([
      store.loadProjects(paths),
      this.loadedParent ? store.loadProjectByPath(this.loadedParent) : null
    ])
    return new ProjectScope(spec, projects, store, parent)
  }

  private scopeDependsOn(path: string): boolean {
    const projects = this.projectScope?.projects
    if (!projects) return false
    return projects.some(
      (project) =>
        project.filePath === path || this.plugin.index.ancestorRefs(project.filePath).some((ref) => ref.path === path)
    )
  }

  /**
   * Something outside the DOM changed: a project in scope, or a setting that decides how
   * it is drawn. The store keeps one instance per file, so the projects are already
   * current and only the DOM needs catching up.
   */
  redraw(): void {
    const fieldsMoved = this.followDefaultFields()
    if (!this.projectScope || !this.spec) return
    if (!this.projectScope.primary) {
      this.renderEmptyScope()
      return
    }
    // A settings edit may have changed a palette, which the scope has resolved and kept.
    this.projectScope.invalidate()
    refreshTabTitle(this.leaf)
    // Rebuilding the header would drop the caret out of the search box.
    if (this.headerEl.contains(activeDocument.activeElement)) {
      this.renderTop()
      this.syncHeader()
    } else this.renderHeader()
    if (fieldsMoved || !sameValue(this.drawnMilestones, this.milestoneShow())) this.renderCurrentView()
    void this.refreshProject()
  }

  private async loadScope(): Promise<void> {
    this.ensureInitialized()
    if (!this.spec) return
    this.noneTicked = false
    this.projectScope = await this.readScope(this.spec, this.paths(this.spec))
    if (!this.projectScope.primary) {
      this.renderEmptyScope()
      return
    }
    if (this.defaultViewAppliedFor !== this.projectScope.key) {
      this.defaultViewAppliedFor = this.projectScope.key
      this.currentView = this.projectScope.config.defaultView
    }
    this.loadFilterFromSettings()
    if (this.openMode) this.currentView = this.openMode
    this.openMode = null
    this.zoom = clampZoom(Number(this.app.loadLocalStorage(this.zoomKey())) || 100)
    refreshTabTitle(this.leaf)
    this.renderHeader()
    this.renderCurrentView()
  }

  /** Another choice of projects under the same page: the tools keep their state, and an open panel its button. */
  private async showAdded(key: string, added: string[]): Promise<void> {
    if (!this.spec) return
    rememberProjectSet(this.plugin.settings, key, { added })
    void this.plugin.saveSettings()
    const paths = this.paths(this.spec)
    const scope = await this.readScope(this.spec, paths)
    // A tick made meanwhile loads its own.
    if (this.loadedPaths !== paths) return
    this.projectScope = scope
    this.syncSets()
    this.syncHeader()
    this.renderCurrentView()
  }

  /** Moves this leaf to another scope in the same mode. */
  private async goTo(spec: ScopeSpec): Promise<void> {
    // Through the leaf, so the scope being left goes into the tab's history.
    await this.leaf.setViewState({
      type: PM_PROJECT_VIEW_TYPE,
      state: { scope: spec, mode: this.currentView }
    })
  }

  /** Default fields set while this view is open show at once, where nothing was changed here. */
  private followDefaultFields(): boolean {
    const { defaultFields } = this.plugin.settings
    if (sameValue(defaultFields, this.defaultFields)) return false
    if (!this.activeSavedViewId) {
      this.fields = { ...structuredClone(defaultFields), ...ownFields(this.fields, this.defaultFields) }
    }
    this.defaultFields = structuredClone(defaultFields)
    return true
  }

  private loadFilterFromSettings(): void {
    const saved = this.projectScope ? this.plugin.settings.projectFilters[this.projectScope.key] : undefined
    if (saved) {
      this.query.filter = saved.filter
      this.activeSavedViewId = saved.activeSavedViewId
      this.sort = saved.sort
      this.ganttSort = saved.ganttSort ?? []
      this.group = saved.group
      // A mode left as it came follows the settings; a saved view says for itself what it shows.
      this.defaultFields = structuredClone(this.plugin.settings.defaultFields)
      this.fields = saved.activeSavedViewId
        ? saved.fields
        : { ...structuredClone(this.plugin.settings.defaultFields), ...saved.fields }
      this.granularity = saved.ganttGranularity
      this.nonWorkingDays = saved.nonWorkingDays
      this.milestones = saved.milestones ?? {}
      return
    }
    this.query.filter = makeDefaultFilter()
    this.activeSavedViewId = null
    this.sort = makeDefaultSort()
    this.ganttSort = []
    this.group = makeDefaultGroup()
    this.defaultFields = structuredClone(this.plugin.settings.defaultFields)
    this.fields = structuredClone(this.defaultFields)
    this.nonWorkingDays = {}
    this.milestones = {}
    this.granularity = this.plugin.settings.ganttGranularity
    // A scope seen for the first time opens with its starred view, and keeps it from then on.
    const starred = this.savedViews().find((view) => view.isDefault)
    if (starred) {
      this.applySavedView(starred)
      void this.persistFilter()
    }
  }

  private applySavedView(view: SavedView): void {
    this.query.filter = structuredClone(view.filter)
    this.activeSavedViewId = view.id
    this.sort = structuredClone(view.sort)
    this.ganttSort = structuredClone(view.ganttSort ?? [])
    if (view.group) this.group = structuredClone(view.group)
    if (view.fields) this.fields = structuredClone(view.fields)
    if (view.ganttGranularity) this.granularity = view.ganttGranularity
    if (view.nonWorkingDays) this.nonWorkingDays = structuredClone(view.nonWorkingDays)
    if (view.milestones) this.milestones = structuredClone(view.milestones)
    if (view.viewMode) this.currentView = view.viewMode
  }

  private activeView(): SavedView | undefined {
    return this.savedViews().find((view) => view.id === this.activeSavedViewId)
  }

  /** What differs from the active saved view, as the reader would name it. */
  private viewChanges(): string[] {
    const active = this.activeView()
    if (!active) return []
    const labels = {
      filter: t('header.changedFilter'),
      sort: t('header.changedSort'),
      group: t('header.changedGroup'),
      fields: t('header.changedFields'),
      mode: t('header.mode'),
      scale: t('header.scale'),
      days: t('header.changedDays'),
      milestones: t('milestones.label')
    }
    const state = {
      filter: this.query.filter,
      sort: this.sort,
      ganttSort: this.ganttSort,
      group: this.group,
      fields: this.fields,
      mode: this.currentView,
      granularity: this.granularity,
      nonWorkingDays: this.nonWorkingDays,
      milestones: this.milestones
    }
    return viewDifferences(active, state).map((part) => labels[part])
  }

  private async persistFilter(): Promise<void> {
    if (!this.projectScope) return
    this.plugin.settings.projectFilters[this.projectScope.key] = {
      filter: this.query.filter,
      activeSavedViewId: this.activeSavedViewId,
      sort: this.sort,
      ...(this.ganttSort.length && { ganttSort: this.ganttSort }),
      group: this.group,
      fields: this.activeSavedViewId ? this.fields : ownFields(this.fields, this.plugin.settings.defaultFields),
      ganttGranularity: this.granularity,
      nonWorkingDays: this.nonWorkingDays,
      ...(Object.keys(this.milestones).length && { milestones: this.milestones })
    }
    await this.plugin.saveSettings()
  }

  /** One project owns its saved views; a group of them has no file to keep them in. */
  private savedViews(): SavedView[] {
    if (!this.projectScope) return []
    if (this.projectScope.spec.kind === 'project') return this.projectScope.primary?.savedViews ?? []
    return this.plugin.settings.scopeViews[this.projectScope.key] ?? []
  }

  private async persistSavedViews(views: SavedView[]): Promise<void> {
    if (!this.projectScope) return
    const primary = this.projectScope.primary
    if (this.projectScope.spec.kind === 'project' && primary) {
      primary.savedViews = views
      await this.plugin.store.saveProject(primary)
      return
    }
    this.plugin.settings.scopeViews[this.projectScope.key] = views
    await this.plugin.saveSettings()
  }

  private renderEmptyScope(): void {
    this.top?.destroy()
    this.header?.destroy()
    this.header = null
    this.top = renderPageHeader(this.topEl, this.native, {
      icon: 'folder-x',
      title: t('common.project'),
      above: [homeCrumb(this.plugin, this.leaf)]
    })
    this.bodyEl.empty()
    this.bodyEl.removeClass('pm-hidden')
    this.emptyEl.addClass('pm-hidden')
    const msg = this.bodyEl.createDiv('pm-empty-state')
    msg.createEl('h3', { text: t('projectView.nothingToShow') })
    msg.createEl('p', { text: t('projectView.missing') })
  }

  private renderHeader(): void {
    const scope = this.projectScope
    const primary = scope?.primary
    if (!scope || !primary) return
    this.renderTop(true)
    this.header?.destroy()
    const header = new ViewHeader(this.toolsEl)
    this.header = header
    header.el.addClass('pm-vh--tools')
    header.el.toggleClass('pm-vh--quiet', this.currentView === 'calendar')
    this.renderSetsSlot(header.view)
    this.renderViewSlot(header.view)
    this.renderQuerySlot(header.query)
    this.renderOptionsSlot(header.options, scope)
    this.renderActionsSlot(header.actions)
    header
      .setTuneItems(() => this.tuneItems())
      .setTuneSheet(() => this.tuneSheet())
      .setMoreMenu((menu, anchor) => this.fillMoreMenu(menu, anchor))
    this.renderCalendarNav()
    this.syncHeader()
  }

  /** The calendar pages and scales from the tool row, ahead of what every view has there. */
  private renderCalendarNav(): void {
    if (!this.header || this.currentView !== 'calendar' || !(this.subview instanceof CalendarView)) return
    this.header.start.empty()
    this.subview.renderNav(this.header.start)
  }

  /** After the calendar moved or changed: its page's name, and the count of tasks without a date. */
  private syncCalendar(): void {
    const { header, projectScope } = this
    if (!header || !projectScope) return
    this.renderCalendarNav()
    header.options.empty()
    this.renderOptionsSlot(header.options, projectScope)
    header.fit()
  }

  /** Where this is and its tabs. Left alone when it would come out the same, unless told to. */
  private renderTop(anew = false): void {
    if (!this.projectScope?.primary) return
    const ref = this.about()
    const above = ref ? this.plugin.index.ancestorRefs(ref.path) : []
    const drawn = JSON.stringify([
      this.currentView,
      ref && this.plugin.index.isArchived(ref.path),
      [...above, ref].map((entry) => entry && [entry.path, entry.title, entry.icon, entry.color]),
      ref && projectSiblings(this.plugin, ref.path).map((entry) => entry.path)
    ])
    if (!anew && drawn === this.topDrawn) return
    this.topDrawn = drawn
    const onTab = !!this.topEl.querySelector('.pm-tab:focus')
    this.top?.destroy()
    this.top = renderPageHeader(this.topEl, this.native, {
      icon: ref ? ref.icon : 'library',
      color: ref?.color,
      title: ref?.title ?? t('dashboard.title'),
      above: ref ? crumbsAbove(this.plugin, ref.path, 'overview', this.leaf) : [],
      onPick: ref ? siblingPicker(this.plugin, ref.path, this.currentView, this.leaf) : undefined,
      tabs: (header) =>
        renderPageTabs(header, this.plugin, {
          path: ref?.path ?? null,
          active: this.currentView,
          leaf: this.leaf,
          onMode: (mode) => this.switchMode(mode)
        }),
      actions: (header) => {
        if (ref) renderProjectActions(header, this.plugin, ref.path, this.leaf)
      }
    })
    if (onTab) this.topEl.querySelector<HTMLElement>('.pm-tab[aria-selected="true"]')?.focus()
  }

  /** Brings the parts that follow the filter, sort and task counts up to date without rebuilding them. */
  private syncHeader(): void {
    this.syncMilestones()
    const active = this.activeView()
    const counts = this.taskCounts()
    this.viewSlot?.sync({
      name: active?.name ?? t('header.allTasks'),
      saved: !!active,
      dirty: this.viewChanges().length > 0,
      count: this.countLabel(counts)
    })
    this.syncFilterEmpty(counts)
    const filters = countActiveFilters(this.query.filter)
    this.filterButton?.setBadge(filters).setActive(filters > 0)
    this.searchBox?.setValue(this.query.text)
    this.header?.tune.setBadge(filters).setActive(isQueryActive(this.query))
    if (this.groupButton && this.currentView !== 'kanban') {
      const { field, label, isDefault } = this.tableGrouping()
      this.groupButton
        .setLabel(isDefault ? t('header.group') : label)
        .setDetail(isDefault && field !== NO_GROUPS ? label : '')
        .setActive(!isDefault)
    } else if (this.groupButton) {
      const label = this.groupSummary()
      const hidden = this.boardColumnsNow().filter((column) => column.hidden).length
      this.groupButton
        .setLabel(label || t('header.group'))
        .setDetail(hidden ? tn('header.hiddenCount', hidden) : '')
        .setActive(!!label)
    }
    if (this.fieldsButton) {
      const hidden = this.hiddenFieldCount()
      this.fieldsButton.setDetail(hidden ? tn('header.hiddenCount', hidden) : '').setActive(this.fieldsChanged())
    }
    this.zoomStepper?.setValue(`${this.zoom}%`, this.zoom <= MIN_ZOOM, this.zoom >= MAX_ZOOM)
    this.daysButton?.setActive(!!this.nonWorkingDays.weekends || !!this.nonWorkingDays.holidays)
    this.milestonesButton?.setTooltip(this.milestoneHint()).setActive(this.milestonesPicked())
    if (this.sortButton) syncSortButton(this.sortButton, this.sortSummary(), this.sortsByDefault())
    this.header?.fit()
  }

  /** Replaces a body the filter has emptied with a way back: the one condition that frees the most tasks. */
  private syncFilterEmpty(counts: { shown: number; total: number }): void {
    const scope = this.projectScope
    if (scope && !counts.total && this.query.hideMilestones && scope.tasks().some((task) => !task.archived)) {
      this.emptyEl.empty()
      this.emptyEl.removeClass('pm-hidden')
      this.bodyEl.addClass('pm-hidden')
      new EmptyState(this.emptyEl)
        .setIcon(MILESTONE_ICON)
        .setTitle(t('milestones.allHidden'))
        .setAction(t('milestones.show'), () => this.setMilestones('rows'))
      return
    }
    const emptied = !!scope && isQueryActive(this.query) && counts.shown === 0 && counts.total > 0
    this.emptyEl.empty()
    this.emptyEl.toggleClass('pm-hidden', !emptied)
    this.bodyEl.toggleClass('pm-hidden', emptied)
    if (!scope || !emptied) return
    const state = new EmptyState(this.emptyEl).setIcon('search-x')
    const { conditions } = this.query.filter
    if (!conditions.length) {
      state.setTitle(t('filter.noSearchMatch', { text: this.query.text.trim() }))
      return
    }
    const ctx = scope.filterContext(personKeyer(this.plugin.app))
    const tasks = flattenTasks(scope.tasks()).map((flat) => flat.task)
    const best = bestConditionToDrop(tasks, this.query, ctx)
    const apply = (): void => this.handleFilterMutation()
    state.setTitle(t('filter.emptyTitle'))
    if (best) {
      const label = filterFieldLabel(conditions[best.index].field, ctx.customFields)
      state
        .setBody(tn('filter.emptySuggest', best.shown, { label }))
        .setAction(t('filter.removeNamed', { label }), () => {
          conditions.splice(best.index, 1)
          apply()
        })
    } else {
      state.setBody(t('filter.emptyNone'))
    }
    state.addSecondaryAction(t('filter.clearAllFilters'), () => {
      this.query.filter.conditions = []
      apply()
    })
  }

  /** The tasks shown, and how many projects they come from when there are several. */
  private countLabel(counts: { shown: number; total: number }): string {
    const tasks = isQueryActive(this.query)
      ? t('header.shownOf', { shown: counts.shown, total: counts.total })
      : tn('header.taskCount', counts.total)
    const scope = this.projectScope
    if (!scope?.isMulti) return tasks
    return t('header.scopeCount', { projects: tn('scope.projectCount', scope.projects.length), tasks })
  }

  private taskCounts(): { shown: number; total: number } {
    const scope = this.projectScope
    if (!scope) return { shown: 0, total: 0 }
    const ctx = scope.filterContext(personKeyer(this.plugin.app))
    const all = flattenTasks(scope.tasks())
    const { filter, hideMilestones } = this.query
    const total = all.filter(({ task }) =>
      matchesQuery(task, { filter: { ...filter, conditions: [] }, text: '', hideMilestones }, ctx)
    ).length
    const shown = all.filter((flat) => matchesQuery(flat.task, this.query, ctx)).length
    return { shown, total }
  }

  private switchMode(mode: ViewMode): void {
    if (mode === this.currentView) return
    this.currentView = mode
    this.renderHeader()
    this.renderCurrentView()
    this.app.workspace.requestSaveLayout()
  }

  /** The projects to choose from, those under the same main project first. The page's own are listed as fixed. */
  private adderProjects(spec: ScopeSpec): AdderProject[] {
    const { index } = this.plugin
    const about = this.about()
    const own = new Set(about ? resolveScopePaths(spec, index) : [])
    const main = about ? (index.ancestorRefs(about.path)[0] ?? about).path : null
    const out: AdderProject[] = []
    const add = (ref: ProjectRef, parent: string | undefined, section: string): void => {
      const { path, title, icon, color } = ref
      const { total, cancelled } = index.summary(ref)
      out.push({ path, title, icon, color, parent, section, taskCount: total + cancelled, fixed: own.has(path) })
      for (const child of index.childRefs(ref.path)) add(child, ref.path, section)
    }
    const roots = index.rootRefs()
    for (const root of roots) if (root.path === main) add(root, undefined, t('header.sameRoot'))
    for (const root of roots) {
      if (root.path !== main) add(root, undefined, about ? t('header.otherProjects') : '')
    }
    return out
  }

  /** Sets of projects picked before this panel, offered as long as views are saved for them. */
  private olderScopes(spec: ScopeSpec): ProjectAdderProps['presets'] {
    const { settings, index } = this.plugin
    const saved = Object.entries(settings.scopeViews).flatMap(([key, views]): ScopeSpec[] => {
      if (!views.length) return []
      if (key.startsWith('folder:')) return [{ kind: 'folder', path: key.slice('folder:'.length) }]
      return key.startsWith('picked:') ? [{ kind: 'picked', paths: key.slice('picked:'.length).split('|') }] : []
    })
    const listed = saved.some((entry) => scopeKey(entry) === scopeKey(spec)) || spec.kind === 'vault'
    if (!listed) saved.push(spec)
    if (!saved.length) return []
    const label = (entry: ScopeSpec): string => {
      if (entry.kind === 'folder') return entry.path || t('scope.vault')
      if (entry.kind !== 'picked') return t('scope.all')
      return entry.paths.flatMap((path) => index.projectRef(path)?.title ?? []).join(', ')
    }
    return [{ kind: 'vault' } as const, ...saved].map((entry) => ({
      label: label(entry),
      active: scopeKey(entry) === scopeKey(spec),
      onPick: safeAsync(() => this.goTo(entry))
    }))
  }

  private openAdder(anchor: HTMLElement): void {
    const { spec, plugin } = this
    if (!spec) return
    const { index, settings } = plugin
    const about = this.about()
    const key = projectSetKey(spec) ?? ALL_PROJECTS
    openProjectAdder(anchor, {
      projects: this.adderProjects(spec),
      selected: about ? addedPaths(spec, settings, index) : this.noneTicked ? [] : this.paths(spec),
      ...(about && { current: about.path }),
      ...(about &&
        index.childRefs(about.path, index.isArchived(about.path)).length > 0 && {
          subProjects: {
            on: spec.kind === 'subtree',
            onChange: safeAsync(async (on: boolean) => {
              rememberProjectSet(settings, key, { alone: !on })
              await plugin.saveSettings()
              await this.goTo(plugin.router.tasksScope(about.path))
            })
          }
        }),
      ...(!about && { presets: this.olderScopes(spec) }),
      onChange: safeAsync(async (paths: string[]) => {
        // The page of all projects keeps "all" as such, so that new projects show as well.
        const everything =
          !about && index.projectRefs().every((ref) => paths.includes(ref.path) || index.isArchived(ref.path))
        this.noneTicked = !about && !paths.length
        await this.showAdded(key, everything ? [] : paths)
        // From a set picked before this panel, a tick leads back to the page of all projects.
        if (projectSetKey(spec) === null) await this.goTo({ kind: 'vault' })
      })
    })
  }

  /** Whose tasks are listed. It stands before the saved view and the filter, which narrow down what it lets in. */
  private renderSetsSlot(parent: HTMLElement): void {
    const about = this.about()
    const button = new ChipButton(parent)
      .setIcon(about ? 'folder-plus' : 'layers')
      .setChevron(true)
      .setTooltip(t(about ? 'header.addProjectsHint' : 'header.pickProjectsHint'))
    button.el.addClass('pm-vh-sets')
    button.onClick(() => this.openAdder(button.el))
    this.setsButton = button
    this.addedEl = parent.createDiv('pm-added')
    this.syncSets()
  }

  private syncSets(): void {
    const { spec, setsButton: button, addedEl } = this
    if (!spec || !button || !addedEl) return
    const { index, settings } = this.plugin
    const added = addedPaths(spec, settings, index)
    const label = this.about() ? t('header.addProjects') : this.setLabel(spec, added.length)
    button
      .setLabel(label)
      .setAriaLabel(label)
      .setActive(added.length > 0)
    button.setBadge(this.about() ? resolveScopePaths(spec, index).length + added.length : 0)
    addedEl.empty()
    const key = projectSetKey(spec)
    if (key === null) return
    const shown = added.length > MAX_ADDED_CHIPS ? added.slice(0, MAX_ADDED_CHIPS - 1) : added
    for (const path of shown) {
      const title = index.projectRef(path)?.title ?? path
      const chip = addedEl.createDiv('pm-added-chip')
      chip.createSpan({ cls: 'pm-added-title', text: title })
      const remove = new IconButton(chip).setIcon('x').setTooltip(t('header.removeProject', { title }))
      remove.el.setAttribute('aria-label', t('header.removeProject', { title }))
      remove.onClick(
        safeAsync(() =>
          this.showAdded(
            key,
            added.filter((other) => other !== path)
          )
        )
      )
    }
    if (added.length > shown.length) {
      new ChipButton(addedEl).setLabel(`+${added.length - shown.length}`).onClick(() => this.openAdder(button.el))
    }
  }

  private setLabel(spec: ScopeSpec, picked: number): string {
    if (this.noneTicked) return tn('scope.projectCount', 0)
    if (spec.kind === 'vault' && !picked) return t('scope.all')
    if (spec.kind === 'folder') return spec.path || t('scope.vault')
    return tn('scope.projectCount', this.projectScope?.projects.length ?? picked)
  }

  private renderViewSlot(parent: HTMLElement): void {
    this.viewSlot = new SavedViewSlot(parent, {
      onOpen: (anchor) => this.openSavedViews(anchor),
      onSave: safeAsync(() => this.updateActiveView())
    })
  }

  private openSavedViews(anchor: HTMLElement): void {
    const primary = this.projectScope?.primary
    openSavedViewsPopover(anchor, {
      views: this.savedViews().map((view) => ({
        id: view.id,
        name: view.name,
        modeIcon: view.viewMode ? PAGE_ICONS[view.viewMode] : undefined,
        isDefault: view.isDefault
      })),
      activeId: this.activeSavedViewId,
      changes: this.viewChanges(),
      canSave:
        countActiveFilters(this.query.filter) > 0 ||
        !sameValue(this.sort, makeDefaultSort()) ||
        this.ganttSort.length > 0 ||
        !sameValue(this.fields, this.plugin.settings.defaultFields) ||
        this.currentView !== this.projectScope?.config.defaultView,
      builtInName: t('header.allTasks'),
      storageNote:
        this.projectScope?.spec.kind === 'project' && primary
          ? t('header.storedInNote', { name: primary.title })
          : t('header.storedInSettings'),
      onSelect: (id) => this.handleSavedViewSelect(id),
      onSave: (name, isDefault) => this.handleSavedViewSave(name, isDefault),
      onUpdate: (id) => this.handleSavedViewUpdate(id),
      onRevert: () => this.handleSavedViewSelect(this.activeSavedViewId),
      onRename: (id, name) => this.handleSavedViewRename(id, name),
      onDelete: (id) => this.handleSavedViewDelete(id),
      onReorder: (ids) => this.handleSavedViewReorder(ids),
      onSetDefault: (id) => this.handleSavedViewDefault(id)
    })
  }

  private async updateActiveView(): Promise<void> {
    if (this.activeSavedViewId && this.viewChanges().length) await this.handleSavedViewUpdate(this.activeSavedViewId)
  }

  private renderQuerySlot(parent: HTMLElement): void {
    this.searchBox = new SearchBox(parent, this.searchProps())
    const filterButton = new ChipButton(parent)
      .setIcon('list-filter')
      .setLabel(t('header.filter'))
      .setAriaLabel(t('header.filter'))
    filterButton.onClick(() => this.openFilter(filterButton.el))
    this.filterButton = filterButton
    this.sortButton = this.groupButton = null
    if (isArranged(this.currentView)) this.renderArrangeButtons(parent)
    const fieldsButton = new ChipButton(parent)
      .setIcon('columns-3')
      .setLabel(t('header.fields'))
      .setAriaLabel(t('header.fields'))
    fieldsButton.onClick(() => this.openFields(fieldsButton.el))
    this.fieldsButton = fieldsButton
  }

  private renderArrangeButtons(parent: HTMLElement): void {
    const sortButton = new ChipButton(parent).setAriaLabel(t('header.sort'))
    sortButton.onClick(() => this.openSort(sortButton.el))
    this.sortButton = sortButton
    const groupButton = new ChipButton(parent).setIcon('group').setAriaLabel(t('header.group'))
    groupButton.onClick(() => this.openGroup(groupButton.el))
    this.groupButton = groupButton
  }

  private searchProps(): SearchBoxProps {
    return {
      value: this.query.text,
      label: t('header.search'),
      placeholder: t('taskForm.searchTasks'),
      clearLabel: t('common.clear'),
      onChange: (value) => {
        this.query.text = value
        this.syncHeader()
        this.refreshSubview()
      }
    }
  }

  private openFilter(anchor: HTMLElement): void {
    const setup = this.filterSetup()
    if (setup) openFilterPopover(anchor, setup, () => this.handleFilterMutation(), 'list')
  }

  private openSort(anchor: HTMLElement): void {
    openSortPopover(anchor, this.sortProps())
  }

  /** The sort of the mode in view, and what it starts out as. */
  private modeSort(from?: { sort: SortRule[]; ganttSort?: SortRule[] }): SortRule[] {
    if (this.currentView === 'gantt') return from ? (from.ganttSort ?? []) : this.ganttSort
    return from ? from.sort : this.sort
  }

  /** What the sort panel edits; `after` runs after each change, for a host that follows it. */
  private sortProps(after?: () => void): SortPopoverProps {
    const sorted = (): void => {
      this.syncHeader()
      this.refreshSubview()
      void this.persistFilter()
      after?.()
    }
    return {
      fields: sortFields(this.projectScope?.config),
      sort: this.modeSort(),
      onChange: sorted,
      onReset: () => {
        const sort = this.modeSort()
        const start = this.modeSort(this.activeView() ?? { sort: makeDefaultSort() })
        sort.splice(0, sort.length, ...structuredClone(start))
        sorted()
      },
      tieNote: t('sort.tieNote')
    }
  }

  private openFields(anchor: HTMLElement): void {
    const props = this.fieldsProps()
    if (props) openFieldsPopover(anchor, props)
  }

  private fieldsProps(after?: () => void): FieldsPopoverProps | null {
    const scope = this.projectScope
    if (!scope) return null
    return {
      mode: this.currentView,
      fields: this.fields,
      catalog: scope.fieldCatalog(),
      onChange: () => {
        this.handleFieldsChange()
        after?.()
      }
    }
  }

  /** The sort as the header names it. */
  private sortSummary(): SortSummary | undefined {
    return summarizeSort(sortFields(), this.modeSort())
  }

  private sortsByDefault(): boolean {
    return sameValue(this.modeSort(), this.modeSort({ sort: makeDefaultSort() }))
  }

  private fieldsChanged(): boolean {
    const mode = this.currentView
    return !sameValue(this.fields[mode], this.plugin.settings.defaultFields[mode])
  }

  /** How many of the mode's default fields are hidden, counted only once the mode's fields were changed. */
  private hiddenFieldCount(): number {
    const scope = this.projectScope
    const mode = this.currentView
    if (!scope || !this.fieldsChanged()) return 0
    // Counted against the defaults, so fields a mode never shows unless asked don't read as hidden.
    const catalog = scope.fieldCatalog()
    const shown = shownFields(this.fields, mode, catalog)
    return shownFields({}, mode, catalog).filter((id) => !shown.includes(id)).length
  }

  /** The query and option controls as the Tune button lists them in a narrow header. */
  private tuneItems(): TuneItem[][] {
    const scope = this.projectScope
    if (!scope?.primary) return []
    const filters = countActiveFilters(this.query.filter)
    const sort = this.sortSummary()
    const hidden = this.hiddenFieldCount()
    const query: TuneItem[] = [
      {
        icon: 'search',
        label: t('header.search'),
        state: this.query.text.trim(),
        onOpen: (anchor) => openSearchPopover(anchor, this.searchProps())
      },
      {
        icon: 'list-filter',
        label: t('header.filter'),
        state: filters ? String(filters) : '',
        onOpen: (anchor) => this.openFilter(anchor)
      }
    ]
    const options = this.viewOptions(scope).map((option): TuneItem => {
      if (option !== 'zoom') return { icon: option.icon, label: option.label, state: option.value, onOpen: option.run }
      return {
        icon: 'zoom-in',
        label: t('timeline.zoom'),
        control: (parent) => {
          const sync = (): void => {
            stepper.setValue(`${this.zoom}%`, this.zoom <= MIN_ZOOM, this.zoom >= MAX_ZOOM)
          }
          const stepper = new Stepper(parent, this.zoomProps(sync))
          sync()
        }
      }
    })
    if (isArranged(this.currentView)) {
      query.push({
        icon: 'arrow-down-up',
        label: t('header.sort'),
        state: sort ? `${sort.label} ${sort.more}`.trim() : '',
        onOpen: (anchor) => this.openSort(anchor)
      })
      query.push({
        icon: 'group',
        label: t('header.group'),
        state: this.currentView !== 'kanban' ? this.tableGrouping().label : this.groupSummary(),
        onOpen: (anchor) => this.openGroup(anchor)
      })
    }
    query.push({
      icon: 'columns-3',
      label: t('header.fields'),
      state: hidden ? tn('header.hiddenCount', hidden) : '',
      onOpen: (anchor) => this.openFields(anchor)
    })
    return [query, options]
  }

  /** Rebuilt rather than refreshed, so the table keeps its scroll position while its columns change. */
  private handleFieldsChange(): void {
    const mode = this.currentView
    const catalog = this.projectScope?.fieldCatalog()
    // The built-in fields leave no trace, and would give way to those set as default.
    if (catalog && this.plugin.settings.defaultFields[mode] && !this.fields[mode]) {
      this.fields[mode] = { visible: shownFields({}, mode, catalog), knowsTags: true }
    }
    this.syncHeader()
    this.renderCurrentView()
    void this.persistFilter()
  }

  /** The board's field as the Group button names it, or nothing while the board groups by status untouched. */
  private groupSummary(): string {
    const setup = this.groupSetup()
    if (!setup) return ''
    const field = boardField(setup, this.group)
    const columns = this.group.columns?.[field]
    const changed =
      field !== makeDefaultGroup().field ||
      !!this.group.hideEmpty ||
      !!columns?.hidden?.length ||
      !!columns?.order?.length
    return changed ? filterFieldLabel(field, setup.ctx.customFields) : ''
  }

  private groupSetup() {
    const scope = this.projectScope
    return scope ? scope.filterSetup(this.query.filter, personKeyer(this.plugin.app)) : null
  }

  /** The board's columns as the Group popover lists them: every task the filter lets through. */
  private boardColumnsNow(): BoardColumn[] {
    const setup = this.groupSetup()
    const scope = this.projectScope
    if (!setup || !scope) return []
    const candidates = boardCandidates(
      scope.tasks(),
      shownFields(this.fields, 'kanban', scope.fieldCatalog()),
      this.query.hideMilestones
    )
    const shown = candidates.filter((task) => matchesQuery(task, this.query, setup.ctx))
    return boardColumns(setup, this.group, shown)
  }

  /** What the table's headings stand for, as the Group button names it. */
  private tableGrouping(): { field: string; label: string; isDefault: boolean } {
    const setup = this.groupSetup()
    if (!setup) return { field: NO_GROUPS, label: '', isDefault: true }
    const field = tableGroupField(setup, this.group)
    return {
      field,
      label: this.groupLabel(field, setup.ctx.customFields),
      isDefault: field === tableGroupField(setup, { field: this.group.field })
    }
  }

  private groupLabel(field: string, customFields: CustomFieldDef[]): string {
    return field === NO_GROUPS ? t('header.groupNone') : filterFieldLabel(field, customFields)
  }

  private openTableGroup(anchor: HTMLElement): void {
    const setup = this.groupSetup()
    if (!setup) return
    const current = tableGroupField(setup, this.group)
    const menu = new PluginMenu()
    const add = (field: string): void => {
      menu.addItem((item) =>
        item
          .setTitle(this.groupLabel(field, setup.ctx.customFields))
          .setChecked(field === current)
          .onClick(() => {
            this.group.table = field
            // Back at what the view starts with, there is nothing to remember.
            if (field === tableGroupField(setup, { field: this.group.field })) delete this.group.table
            this.renderHeader()
            this.renderCurrentView()
            void this.persistFilter()
          })
      )
    }
    add(NO_GROUPS)
    menu.addSeparator()
    tableGroupFields(setup).forEach(add)
    showMenuBelow(menu, anchor)
  }

  private openGroup(anchor: HTMLElement): void {
    if (this.currentView !== 'kanban') {
      this.openTableGroup(anchor)
      return
    }
    const props = this.groupProps()
    if (props) openGroupPopover(anchor, props)
  }

  private groupProps(after?: () => void): GroupPopoverProps | null {
    const setup = this.groupSetup()
    if (!setup) return null
    return {
      fields: groupableFields(setup).map((id) => ({ id, label: filterFieldLabel(id, setup.ctx.customFields) })),
      group: this.group,
      field: () => boardField(setup, this.group),
      columns: () => this.boardColumnsNow(),
      onChange: () => {
        this.syncHeader()
        this.refreshSubview()
        void this.persistFilter()
        after?.()
      }
    }
  }

  /** The phone's sheet: a tab for each query control this mode has, and how many tasks it leaves. */
  private tuneSheet(): TuneSheetProps {
    const tabs: SheetTab[] = []
    const setup = this.filterSetup()
    if (setup) {
      tabs.push({
        id: 'filter',
        label: t('header.filter'),
        badge: () => countActiveFilters(this.query.filter),
        render: (parent, changed) =>
          renderFilterPanel(
            parent,
            setup,
            () => {
              this.handleFilterMutation()
              changed()
            },
            'list',
            { showClear: false }
          )
      })
    }
    this.addArrangementTabs(tabs)
    return {
      tabs,
      clear: {
        label: t('filter.clearAll'),
        canClear: () => countActiveFilters(this.query.filter) > 0,
        onClear: () => {
          this.query.filter.conditions = []
          this.query.filter.showArchived = false
          this.handleFilterMutation()
        }
      },
      doneLabel: () => tn('header.showTasks', this.taskCounts().shown)
    }
  }

  private addArrangementTabs(tabs: SheetTab[]): void {
    if (isArranged(this.currentView)) {
      tabs.push({
        id: 'sort',
        label: t('header.sort'),
        render: (parent, changed) => renderSortPanel(parent, this.sortProps(changed))
      })
    }
    if (this.currentView === 'kanban') {
      tabs.push({
        id: 'group',
        label: t('header.group'),
        render: (parent, changed) => {
          const props = this.groupProps(changed)
          if (props) renderGroupPanel(parent, props)
        }
      })
    }
    tabs.push({
      id: 'fields',
      label: t('header.fields'),
      render: (parent, changed) => {
        const props = this.fieldsProps(changed)
        if (props) renderFieldsPanel(parent, props)
      }
    })
  }

  /** The phone's "More" menu: the options the header has no room for. */
  private fillMoreMenu(menu: PlatformMenu, anchor: HTMLElement): void {
    const scope = this.projectScope
    if (!scope?.primary) return
    const options = this.viewOptions(scope)
    for (const option of options) {
      if (option === 'zoom') {
        menu.addItem((item) =>
          item
            .setTitle(t('timeline.zoomIn'))
            .setIcon('zoom-in')
            .setDisabled(this.zoom >= MAX_ZOOM)
            .onClick(() => this.setZoom(stepZoom(this.zoom, 1)))
        )
        menu.addItem((item) =>
          item
            .setTitle(t('timeline.zoomOut'))
            .setIcon('zoom-out')
            .setDisabled(this.zoom <= MIN_ZOOM)
            .onClick(() => this.setZoom(stepZoom(this.zoom, -1)))
        )
        continue
      }
      const title = option.value ? `${option.label}: ${option.value}` : option.label
      menu.addItem((item) =>
        item
          .setTitle(title)
          .setIcon(option.icon)
          .onClick(() => option.run(anchor))
      )
    }
    if (this.currentView === 'gantt') {
      menu.addSeparator()
      menu.addItem((item) =>
        item
          .setTitle(t('projectView.addMilestone'))
          .setIcon(MILESTONE_ICON)
          .onClick(() => this.addTask({ type: 'milestone' }))
      )
    }
  }

  private renderOptionsSlot(parent: HTMLElement, scope: ProjectScope): void {
    this.zoomStepper = null
    this.daysButton = null
    this.milestonesButton = null
    for (const option of this.viewOptions(scope)) {
      if (option === 'zoom') {
        this.zoomStepper = new Stepper(parent, this.zoomProps())
        continue
      }
      const chip = new ChipButton(parent).setAriaLabel(option.label)
      if (option.chip === 'value') chip.setLabel(option.value ?? '').setChevron(true)
      else chip.setIcon(option.icon).setLabel(option.chip === 'label' ? option.label : '')
      if (option.chip === 'icon') chip.setTooltip(option.label)
      chip.onClick(() => option.run(chip.el))
      if (option.on !== undefined) {
        chip.setActive(option.on).el.setAttribute('aria-pressed', String(option.on))
      }
      if (option.badge) chip.setBadge(option.badge)
      if (option.id === 'days') this.daysButton = chip
      if (option.id === 'milestones') this.milestonesButton = chip
    }
  }

  /**
   * The mode's own controls in their order: on the timeline Today, the scale, the zoom and the
   * non-working days, then collapse on the table and the timeline. The options slot, the Tune list
   * and the More menu all draw this list; `zoom` stands for the stepper, which each draws its own way.
   */
  private viewOptions(scope: ProjectScope): (ViewOption | 'zoom')[] {
    const options: (ViewOption | 'zoom')[] = []
    if (this.currentView === 'calendar' && this.subview instanceof CalendarView) options.push(...this.subview.options())
    if (this.currentView === 'gantt') {
      options.push(
        {
          id: 'today',
          icon: 'calendar-check',
          label: t('gantt.today'),
          chip: 'label',
          run: () => this.scrollToToday()
        },
        {
          id: 'scale',
          icon: 'calendar-range',
          label: t('header.scale'),
          value: granularityLabel(this.granularity),
          chip: 'value',
          run: (anchor) => this.openScaleMenu(anchor)
        },
        'zoom',
        {
          id: 'days',
          icon: 'calendar-off',
          label: t('timeline.nonWorkingDays'),
          chip: 'icon',
          run: (anchor) => this.openNonWorkingDays(anchor)
        },
        {
          id: 'lines',
          icon: 'grid',
          label: t('timeline.gridLines'),
          chip: 'icon',
          on: this.plugin.settings.ganttGridLines,
          run: () => this.toggleGridLines()
        }
      )
    }
    options.push(this.milestoneOption())
    if (this.currentView === 'table' || this.currentView === 'gantt') {
      const folded = this.allFolded(scope)
      this.foldShown = folded
      options.push({
        id: 'collapse',
        icon: folded ? 'chevrons-up-down' : 'chevrons-down-up',
        label: folded ? t('gantt.expandAll') : t('gantt.collapseLevel'),
        chip: 'icon',
        run: () => this.foldOrOpenAll(this.projectScope ?? scope)
      })
    }
    return options
  }

  private milestoneMode(): MilestoneMode {
    return milestoneMode(this.currentView, this.milestones, this.plugin.settings.defaultMilestones)
  }

  /** How this view shows the milestones of its projects, and those of the project above. */
  private milestoneShow(): MilestoneShow {
    const { defaultMilestones } = this.plugin.settings
    const inView = !!this.projectScope?.parentInView
    return {
      own: this.milestoneMode(),
      parents: parentMilestoneMode(this.currentView, this.milestones, defaultMilestones, inView)
    }
  }

  /** Whether there is a project above, and this view can show its milestones. */
  private offersParents(): boolean {
    return !!this.projectScope?.parent && isDatedView(this.currentView)
  }

  /** Whether the view does anything but list its own milestones, for the button to say so. */
  private milestonesPicked(): boolean {
    const { own, parents } = this.milestoneShow()
    if (own !== 'rows') return true
    return this.offersParents() && parents !== (this.projectScope?.parentInView ? 'rows' : 'hidden')
  }

  private syncMilestones(): void {
    const { projectScope: scope } = this
    const { own, parents } = this.milestoneShow()
    // With the project above in view, its milestones are among the tasks and hidden or not by themselves.
    this.query.hideMilestones =
      scope?.parentInView && own !== parents
        ? (task) => (scope.isParents(task.id) ? parents : own) === 'hidden'
        : own === 'hidden'
  }

  private linesFit(): boolean {
    return milestoneLinesFit(this.sort, this.tableGrouping().field, this.query.text)
  }

  /** What the button is for and how milestones show now, or what keeps the lines from showing. */
  private milestoneHint(): string {
    const { own, parents } = this.milestoneShow()
    const withParents = this.offersParents()
    const lines = own === 'lines' || (withParents && parents === 'lines')
    if (lines && this.currentView === 'table' && !this.linesFit()) return t('milestones.linesPaused')
    if (!withParents) return `${t('milestones.label')} · ${t(`milestones.${own}`)}`
    return [
      `${t('milestones.own')} · ${t(`milestones.${own}`)}`,
      `${t('milestones.parents')} · ${t(`milestones.${parents}`)}`
    ].join('\n')
  }

  private milestoneOption(): ViewOption {
    const mode = this.milestoneMode()
    return {
      id: 'milestones',
      icon: MILESTONE_ICON,
      label: t('milestones.label'),
      value: mode === 'rows' ? '' : t(`milestones.${mode}`),
      chip: 'icon',
      run: (anchor) => this.openMilestones(anchor)
    }
  }

  private openMilestones(anchor: HTMLElement): void {
    if (this.offersParents()) {
      const { own, parents } = this.milestoneShow()
      openMilestonesPopover(anchor, [
        { label: t('milestones.own'), ofParent: false, mode: own, onPick: (mode) => this.setMilestones(mode) },
        {
          label: t('milestones.parents'),
          project: this.projectScope?.parent?.title,
          ofParent: true,
          mode: parents,
          onPick: (mode) => this.setMilestones(mode, true)
        }
      ])
      return
    }
    const menu = new PluginMenu()
    for (const mode of milestoneChoices(this.currentView)) {
      menu.addItem((item) =>
        item
          .setTitle(t(`milestones.${mode}`))
          .setChecked(mode === this.milestoneMode())
          .onClick(() => this.setMilestones(mode))
      )
    }
    showMenuBelow(menu, anchor)
  }

  private setMilestones(mode: MilestoneMode, ofParent = false): void {
    const view = this.currentView
    // What the settings say anyway isn't kept, so that the view goes on following them.
    if (ofParent) {
      const { parents = {}, ...own } = this.milestones
      const rest = { ...parents }
      Reflect.deleteProperty(rest, view)
      this.milestones = { ...own, ...(Object.keys(rest).length && { parents: rest }) }
      if (this.milestoneShow().parents !== mode) this.milestones.parents = { ...rest, [view]: mode }
    } else {
      const { parents } = this.milestoneShow()
      Reflect.deleteProperty(this.milestones, view)
      if (this.milestoneMode() !== mode) this.milestones[view] = mode
      // Those of a parent in view went along until now. Each is set by itself, so they stay as they were.
      if (this.offersParents() && this.milestoneShow().parents !== parents) {
        this.milestones.parents = { ...this.milestones.parents, [view]: parents }
      }
    }
    // The table's lines are dates, so the tasks have to run by date for them to rule anything off.
    if (mode === 'lines' && view === 'table' && this.sort[0]?.key !== 'due') {
      const rest = this.sort.filter((rule) => rule.key !== 'due')
      this.sort.splice(0, this.sort.length, { key: 'due', dir: 'asc' }, ...rest.slice(0, MAX_SORT_RULES - 1))
    }
    void this.persistFilter()
    this.renderCurrentView()
    // The header stays, and with it the button an open panel hangs on.
    this.syncHeader()
    this.syncFoldButton()
  }

  private toggleGridLines(): void {
    const { settings } = this.plugin
    settings.ganttGridLines = !settings.ganttGridLines
    void this.plugin.saveSettings()
    this.renderHeader()
    this.refreshSubview()
  }

  private scrollToToday(): void {
    if (this.subview instanceof GanttView) this.subview.scrollToToday()
  }

  private openScaleMenu(anchor: HTMLElement): void {
    const menu = new PluginMenu()
    for (const granularity of GANTT_GRANULARITIES) {
      menu.addItem((item) =>
        item
          .setTitle(granularityLabel(granularity))
          .setChecked(granularity === this.granularity)
          .onClick(() => this.setGranularity(granularity))
      )
    }
    showMenuBelow(menu, anchor)
  }

  /** The zoom stepper's handlers; `onZoom` runs after each step, for a stepper the header doesn't keep current. */
  private zoomProps(onZoom?: () => void): StepperProps {
    const zoomTo = (zoom: number): void => {
      this.setZoom(zoom)
      onZoom?.()
    }
    return {
      decreaseLabel: t('timeline.zoomOut'),
      increaseLabel: t('timeline.zoomIn'),
      resetLabel: t('timeline.resetZoom'),
      onDecrease: () => zoomTo(stepZoom(this.zoom, -1)),
      onIncrease: () => zoomTo(stepZoom(this.zoom, 1)),
      onReset: () => zoomTo(100)
    }
  }

  private openNonWorkingDays(anchor: HTMLElement): void {
    const pop = openNonWorkingDaysPopover(anchor, {
      days: this.nonWorkingDays,
      onChange: () => this.handleTimelineAxisChange(),
      onCalendar: () => {
        pop.close()
        openWorkCalendar(this.plugin)
      }
    })
  }

  /** The table and the timeline head each project's tasks with a row that folds them. */
  private projectsFold(): boolean {
    return (this.currentView === 'table' || this.currentView === 'gantt') && this.tableGrouping().field === 'project'
  }

  /** The rows the fold button folds next: the innermost open ones. */
  private nextToFold(scope: ProjectScope): string[] {
    const setup = this.groupSetup()
    if (!setup) return []
    const { field } = this.tableGrouping()
    const divides = isDivider(scope, this.milestoneShow())
    const linesFit = this.currentView === 'gantt' || this.linesFit()
    const { showArchived } = this.query.filter
    const projects = projectGroups(this.plugin, scope).map(({ project, ...group }) => ({
      ...group,
      tasks: applyTaskFilterPromote(
        splitMilestones(project.tasks, showArchived, (task) => linesFit && divides(task)).tasks,
        this.query,
        setup.ctx
      )
    }))
    const collapsedIds = collapsedTaskIds(this.plugin.settings, scope.projects)
    const rows = layoutRows(headGanttGroups(projects, field, setup), collapsedIds, field !== NO_GROUPS)
    // A filtered table lists every match, under folded tasks too.
    return innermostOpen(rows, collapsedIds, this.currentView === 'gantt' || !isQueryActive(this.query))
  }

  private allFolded(scope: ProjectScope): boolean {
    const { field } = this.tableGrouping()
    return (
      anyCollapsed(this.plugin.settings, scope.projects, this.projectsFold(), field) && !this.nextToFold(scope).length
    )
  }

  /** Keeps the fold button to what a press does, after a row was folded or opened by hand. */
  private syncFoldButton(): void {
    const scope = this.projectScope
    if (!scope || (this.currentView !== 'table' && this.currentView !== 'gantt')) return
    if (this.allFolded(scope) !== this.foldShown) this.renderHeader()
  }

  private foldOrOpenAll(scope: ProjectScope): void {
    const { settings } = this.plugin
    const next = this.nextToFold(scope)
    if (next.length) foldRows(settings, scope.projects, next, scope.primary?.filePath ?? '')
    else openAll(settings, scope.projects, this.projectsFold())
    void this.plugin.saveSettings()
    this.renderHeader()
    this.refreshSubview()
  }

  /** Column widths a phone keeps for itself, since widths set on a wider screen rarely suit it. */
  private phoneWidthsKey(): string {
    return `ensemble-table-widths:${this.projectScope?.key ?? ''}`
  }

  /** The view's fields with this phone's own column widths in place of the view's, for the table to edit. */
  private phoneTableFields(): ViewFields {
    const fields = structuredClone(this.fields)
    const widths = this.app.loadLocalStorage(this.phoneWidthsKey()) as Record<string, number> | null
    if (fields.table) delete fields.table.widths
    if (widths && this.projectScope) {
      const visible = shownFields(this.fields, 'table', this.projectScope.fieldCatalog())
      fields.table = { visible: fields.table?.visible ?? visible, widths }
    }
    return fields
  }

  /** Keeps widths on the device and takes only which columns show back into the view. */
  private handlePhoneTableFields(edited: ViewFields): void {
    const scope = this.projectScope
    if (!scope) return
    const widths = edited.table?.widths
    this.app.saveLocalStorage(this.phoneWidthsKey(), widths && Object.keys(widths).length ? widths : null)
    const catalog = scope.fieldCatalog()
    const visible = shownFields(edited, 'table', catalog)
    if (!sameValue(visible, shownFields(this.fields, 'table', catalog))) {
      this.fields.table = { ...this.fields.table, visible }
      tidyFields(this.fields, catalog)
    }
    this.handleFieldsChange()
  }

  /** Zoom is per device, so it is kept in this vault's local storage rather than in the view. */
  private zoomKey(): string {
    return `ensemble-timeline-zoom:${this.projectScope?.key ?? ''}`
  }

  private setZoom(zoom: number): void {
    if (zoom === this.zoom) return
    this.zoom = zoom
    this.rememberZoom()
    if (this.subview instanceof GanttView) this.subview.setZoom(zoom)
  }

  private rememberZoom(): void {
    this.app.saveLocalStorage(this.zoomKey(), this.zoom === 100 ? null : this.zoom)
    this.syncHeader()
  }

  private handleTimelineAxisChange(): void {
    this.syncHeader()
    this.renderCurrentView()
    void this.persistFilter()
  }

  private setGranularity(granularity: GanttGranularity): void {
    if (granularity === this.granularity) return
    this.granularity = granularity
    void this.persistFilter()
    this.renderHeader()
    this.renderCurrentView()
  }

  private renderActionsSlot(parent: HTMLElement): void {
    const add = new SplitButton(parent).setIcon('plus').setLabel(t('projectView.addTask'))
    add.onClick(() => this.addTask())
    if (this.currentView === 'gantt') {
      add.onMenu(t('header.moreToAdd'), (anchor) => {
        const menu = new PluginMenu()
        menu.addItem((item) =>
          item
            .setTitle(t('projectView.addMilestone'))
            .setIcon(MILESTONE_ICON)
            .onClick(() => this.addTask({ type: 'milestone' }))
        )
        showMenuBelow(menu, anchor, 'right')
      })
    }
  }

  private filterSetup(): FilterSetup | null {
    const scope = this.projectScope
    if (!scope) return null
    const config = scope.config
    return {
      filter: this.query.filter,
      tasks: flattenTasks(scope.tasks()).map((flat) => flat.task),
      ctx: scope.filterContext(personKeyer(this.plugin.app)),
      priorities: config.priorities,
      priorityIcons: config.priorityIcons,
      projects: scope.isMulti
        ? scope.projects.map((project) => ({ id: project.id, title: project.title, color: project.color }))
        : []
    }
  }

  private handleFilterMutation(): void {
    this.syncHeader()
    void this.persistFilter()
    this.refreshSubview()
  }

  private handleSavedViewSelect(id: string | null): void {
    if (!this.projectScope) return
    if (id === null) {
      this.query.filter = makeDefaultFilter()
      this.activeSavedViewId = null
    } else {
      const sv = this.savedViews().find((v) => v.id === id)
      if (!sv) return
      this.applySavedView(sv)
    }
    void this.persistFilter()
    this.renderHeader()
    this.renderCurrentView()
  }

  private async handleSavedViewSave(name: string, isDefault: boolean): Promise<void> {
    if (!this.projectScope) return
    const sv: SavedView = {
      id: makeId(),
      name,
      filter: structuredClone(this.query.filter),
      sort: structuredClone(this.sort),
      ...(this.ganttSort.length && { ganttSort: structuredClone(this.ganttSort) }),
      group: structuredClone(this.group),
      fields: structuredClone(this.fields),
      viewMode: this.currentView,
      ganttGranularity: this.granularity,
      nonWorkingDays: structuredClone(this.nonWorkingDays),
      milestones: structuredClone(this.milestones),
      ...(isDefault ? { isDefault: true } : {})
    }
    this.activeSavedViewId = sv.id
    const views = isDefault ? withDefault(this.savedViews(), null) : this.savedViews()
    await this.persistSavedViews([...views, sv])
    void this.persistFilter()
    this.syncHeader()
  }

  private async handleSavedViewUpdate(id: string): Promise<void> {
    const views = this.savedViews()
    const sv = views.find((v) => v.id === id)
    if (!sv) return
    sv.filter = structuredClone(this.query.filter)
    sv.viewMode = this.currentView
    sv.sort = structuredClone(this.sort)
    if (this.ganttSort.length) sv.ganttSort = structuredClone(this.ganttSort)
    else delete sv.ganttSort
    sv.group = structuredClone(this.group)
    sv.fields = structuredClone(this.fields)
    sv.ganttGranularity = this.granularity
    sv.nonWorkingDays = structuredClone(this.nonWorkingDays)
    sv.milestones = structuredClone(this.milestones)
    this.activeSavedViewId = sv.id
    await this.persistSavedViews(views)
    void this.persistFilter()
    this.syncHeader()
  }

  private async handleSavedViewDelete(id: string): Promise<void> {
    if (this.activeSavedViewId === id) this.activeSavedViewId = null
    await this.persistSavedViews(this.savedViews().filter((v) => v.id !== id))
    void this.persistFilter()
    this.syncHeader()
  }

  private async handleSavedViewRename(id: string, name: string): Promise<void> {
    const views = this.savedViews()
    const sv = views.find((v) => v.id === id)
    if (!sv) return
    sv.name = name
    await this.persistSavedViews(views)
    this.syncHeader()
  }

  private async handleSavedViewReorder(ids: string[]): Promise<void> {
    const byId = new Map(this.savedViews().map((view) => [view.id, view]))
    await this.persistSavedViews(ids.flatMap((id) => byId.get(id) ?? []))
  }

  /** One view per scope carries the star; starring another moves it. */
  private async handleSavedViewDefault(id: string | null): Promise<void> {
    await this.persistSavedViews(withDefault(this.savedViews(), id))
  }

  private refreshSubview(): void {
    this.subview?.render()
  }

  /** With several projects in view, a new task has to say which one it belongs to. */
  private addTask(defaults?: Partial<Task>): void {
    const scope = this.projectScope
    if (!scope) return
    openAddTask(this.plugin, scope, { defaults, onSave: () => this.refreshProject() })
  }

  /** Every box of the project panel was cleared. Not kept: the page starts out with all projects again. */
  private renderNoneTicked(): void {
    this.subview?.destroy?.()
    this.subview = null
    this.bodyEl.empty()
    this.bodyEl.removeClass('pm-hidden')
    this.emptyEl.addClass('pm-hidden')
    const message = this.bodyEl.createDiv('pm-empty-state')
    message.createEl('h3', { text: t('projectView.nothingToShow') })
    message.createEl('p', { text: t('projectView.noneTicked') })
  }

  private renderCurrentView(): void {
    this.syncMilestones()
    this.drawnMilestones = this.milestoneShow()
    const scope = this.projectScope
    if (!scope?.primary) return
    if (this.noneTicked) {
      this.renderNoneTicked()
      return
    }

    let savedGanttScroll: ReturnType<GanttView['getScrollPosition']> | null = null
    let savedGanttLabelWidth: number | null = null
    if (this.currentView === 'gantt' && this.subview instanceof GanttView) {
      savedGanttScroll = this.subview.getScrollPosition()
      savedGanttLabelWidth = this.subview.getLabelWidth()
    }

    let savedTableScrollTop: number | null = null
    if (this.currentView === 'table' && this.subview instanceof TableView) {
      savedTableScrollTop = this.subview.getScrollTop()
    }

    const savedCalendarDate = this.subview instanceof CalendarView ? this.subview.getDate() : undefined

    this.subview?.destroy?.()
    this.bodyEl.empty()
    this.subview = null

    switch (this.currentView) {
      case 'table': {
        const phone = Platform.isPhone
        const fields = phone ? this.phoneTableFields() : this.fields
        const table = new TableView(
          this.bodyEl,
          scope,
          this.plugin,
          () => this.refreshProject(),
          this.query,
          this.sort,
          safeAsync(async () => {
            this.syncHeader()
            await this.persistFilter()
          }),
          this.keyScope,
          fields,
          () => (phone ? this.handlePhoneTableFields(fields) : this.handleFieldsChange()),
          this.group,
          this.milestoneShow()
        )
        if (savedTableScrollTop !== null) table.setPendingScrollTop(savedTableScrollTop)
        this.subview = table
        break
      }
      case 'gantt': {
        const gantt = new GanttView(
          this.bodyEl,
          scope,
          this.plugin,
          () => this.refreshProject(),
          this.query,
          this.granularity,
          this.keyScope,
          this.fields,
          this.zoom,
          this.nonWorkingDays,
          (zoom) => {
            this.zoom = zoom
            this.rememberZoom()
          },
          this.ganttSort,
          this.group,
          this.milestoneShow()
        )
        if (savedGanttScroll) gantt.setPendingScroll(savedGanttScroll)
        if (savedGanttLabelWidth !== null) gantt.setLabelWidth(savedGanttLabelWidth)
        this.subview = gantt
        break
      }
      case 'kanban':
        this.subview = new KanbanView(
          this.bodyEl,
          scope,
          this.plugin,
          () => this.refreshProject(),
          this.query,
          this.sort,
          this.group,
          this.fields,
          (anchor) => this.openGroup(anchor)
        )
        break
      case 'calendar':
        this.subview = new CalendarView(
          this.bodyEl,
          scope,
          this.plugin,
          () => this.refreshProject(),
          this.query,
          this.fields,
          (defaults) => this.addTask(defaults),
          () => this.syncCalendar(),
          savedCalendarDate,
          {
            days: this.nonWorkingDays,
            open: (anchor) => this.openNonWorkingDays(anchor),
            showAll: () => {
              delete this.nonWorkingDays.weekends
              delete this.nonWorkingDays.holidays
              this.handleTimelineAxisChange()
            }
          },
          this.milestoneShow()
        )
        break
      case 'matrix':
        this.subview = new MatrixView(
          this.bodyEl,
          scope,
          this.plugin,
          () => this.refreshProject(),
          this.query,
          this.fields
        )
        break
    }
    this.bodyEl.toggleClass('pm-content--fixed', !['table', 'gantt'].includes(this.currentView))
    this.subview?.render()
  }

  /**
   * Re-render from the projects in memory. Coalesced, so a mutation reporting back
   * through both its own callback and the store's change event paints once.
   */
  refreshProject(): Promise<void> {
    if (this.pendingRefresh) return this.pendingRefresh
    this.pendingRefresh = new Promise((resolve) => {
      window.setTimeout(() => {
        this.pendingRefresh = null
        if (this.projectScope?.primary) {
          if (this.subview?.refresh) this.subview.refresh()
          else if (this.subview) this.subview.render()
          else this.renderCurrentView()
          this.syncHeader()
          this.syncFoldButton()
        }
        resolve()
      }, 0)
    })
    return this.pendingRefresh
  }
}
