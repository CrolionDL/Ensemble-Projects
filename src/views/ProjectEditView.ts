import { renderTaskLayoutEditor } from '#ui/taskLayout'
import type { ViewStateResult } from 'obsidian'
import { ButtonComponent, Menu, ItemView, Notice, WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { ProjectNameConflictError } from '#store'
import { NativeHeader, crumb, crumbsAbove, homeCrumb, renderPageHeader } from '#ui/pageNav'
import { addTabPageItems, refreshTabTitle } from '#ui/tab'
import {
  type CustomFieldDef,
  type PriorityConfig,
  type PriorityIconSet,
  type Project,
  type ProgressRules,
  type ProgressScale,
  type ProjectConfig,
  type ProjectPatch,
  type StatusConfig,
  DEFAULT_PALETTE_COLOR,
  makeId,
  PROJECT_PAGES,
  priorityIconSetLabels,
  collectAllAssignees,
  evenWeight,
  flattenTasks,
  formatDateLong,
  formatScale,
  mergeById,
  nearestPalette,
  nearestTaskLayout,
  resolveProgressRules,
  PROGRESS_MODES,
  PROGRESS_ROLLUPS,
  t,
  tn
} from '@dotpm/core'
import {
  Checkbox,
  Chip,
  safeAsync,
  renderAddButton,
  renderPropRow,
  renderGlyph,
  renderDateControl,
  renderIconControl,
  renderInputControl,
  renderSelectControl,
  customFieldTypeLabels,
  renderCustomFieldListEditor,
  EmptyState,
  IconButton,
  type ViewHeader
} from '@dotpm/ui'
import { confirmDialog } from '#ui/ModalFactory'
import { RULE_TEXT, renderRuleInput, rollupLabels, ruleSource, checkText, modeLabels } from '#ui/ProgressRuleFields'
import { renderThresholdFields } from '#ui/ThresholdFields'
import { renderCard } from './panels'
import { baselineSignature, overrunText, renderBaselineCard } from './planPanels'
import { renderShareBar, renderWeightBar } from '#ui/ShareBar'
import { renderPersonPicker } from '#ui/PersonPicker'
import { renderPriorityListEditor, renderStatusListEditor } from '#ui/PaletteListEditor'
import { askReplacements } from '#modals/ReplaceOptionModal'
import { type PaletteKey, type PaletteOption, replaceBeforeRemoving } from '../components/OptionReplacement'
import { dressMenu } from '#ui/PluginMenu'

export const PM_PROJECT_EDIT_VIEW_TYPE = 'ensemble-project-edit'

export interface ProjectEditState {
  filePath?: string
  [key: string]: unknown
}

export class ProjectEditView extends ItemView {
  plugin: PMPlugin
  private state: ProjectEditState = {}
  private project: Project | null = null
  private headerEl!: HTMLElement
  private header: ViewHeader | null = null
  private native!: NativeHeader
  private container!: HTMLElement
  /** Where the next section goes. */
  private column!: HTMLElement
  private baselineEl: HTMLElement | null = null
  private baselineSignature = ''
  private datesEl: HTMLElement | null = null
  private datesSignature = ''
  private weightsEl: HTMLElement | null = null
  private weightsSignature = ''
  /** Weight changes still being written. The bar is ahead of the index until they land. */
  private savingWeights = 0

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.navigation = true
  }

  getViewType(): string {
    return PM_PROJECT_EDIT_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.project?.title ?? t('common.project')
  }
  getIcon(): string {
    return 'settings'
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (source === 'more-options') dressMenu(menu)
    const project = this.project
    if (!project) return
    addTabPageItems(menu, this.plugin, this.leaf, project.filePath, ['overview', 'note'])
  }

  async setState(state: ProjectEditState, result: ViewStateResult): Promise<void> {
    const changed = state.filePath !== this.state.filePath
    this.state = state
    if (changed) {
      result.history = true
      this.container.scrollTop = 0
    }
    if (changed || !this.project) await this.loadProject()
    await super.setState(state, result)
  }

  getState(): ProjectEditState {
    return this.state
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    this.contentEl.empty()
    this.contentEl.addClass('pm-root')
    this.headerEl = this.contentEl.createDiv('pm-vh-mount')
    this.native = new NativeHeader(this, this.plugin)
    this.container = this.contentEl.createDiv('pm-edit')
    this.register(
      this.plugin.index.onChange(() => {
        this.drawDates()
        this.drawWeights()
        this.drawBaseline()
      })
    )
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.header?.destroy()
    this.header = null
    this.contentEl.empty()
    return Promise.resolve()
  }

  private async loadProject(): Promise<void> {
    const path = this.state.filePath
    this.project = path ? await this.plugin.store.loadProjectByPath(path) : null
    if (!this.project) {
      this.container.empty()
      this.renderPageHeader(null)
      new EmptyState(this.container).setIcon('📋').setTitle(t('project.missingTitle')).setBody(t('project.missingBody'))
      return
    }
    await this.plugin.store.loadProjectBody(this.project)
    refreshTabTitle(this.leaf)
    this.render()
  }

  private readonly save = safeAsync(async (patch: ProjectPatch) => {
    if (!this.project) return
    try {
      await this.plugin.store.updateProject(this.project, patch)
    } catch (e) {
      if (!(e instanceof ProjectNameConflictError)) throw e
      new Notice(e.message)
    }
  })

  /** Sets or clears one override; the config goes away entirely when its last field clears. */
  private patchConfig<K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K] | undefined): void {
    const entries = Object.entries({ ...this.project?.config, [key]: value }).filter(([, v]) => v !== undefined)
    this.save({ config: entries.length ? Object.fromEntries(entries) : undefined })
    // Today's pass ran against the old window, so it has to run again.
    if (key === 'autoArchiveDays') this.plugin.settings.lastAutoArchiveDate = ''
  }

  private section(title: string, hint = ''): HTMLElement {
    const section = renderCard(this.column, title)
    if (hint) section.createDiv({ cls: 'pm-modal-hint', text: hint })
    return section
  }

  render(): void {
    const project = this.project
    if (!project) return
    this.container.empty()

    this.renderPageHeader(project)
    this.renderHeader(project)
    this.column = this.container.createDiv('pm-edit-wide')
    this.renderShares(project)
    this.weightsEl = this.column.createDiv('pm-edit-weights')
    this.weightsSignature = ''
    this.drawWeights()
    this.baselineEl = this.column.createDiv('pm-card')
    this.drawBaseline()
    const grid = this.container.createDiv('pm-edit-grid')
    this.column = grid.createDiv('pm-edit-column')
    this.renderGeneral(project)
    this.renderProgress(project)
    this.renderThresholds(project)
    this.renderCustomFields(project)
    this.renderTaskLayout(project)
    this.column = grid.createDiv('pm-edit-column')
    this.renderStatuses(project)
    this.renderPriorities(project)
    this.renderBehavior(project)
    this.renderDangerZone(project)
  }

  private renderPageHeader(project: Project | null): void {
    const above = project
      ? crumbsAbove(this.plugin, project.filePath, 'overview', this.leaf)
      : [homeCrumb(this.plugin, this.leaf)]
    if (project) {
      const { title, icon, color, filePath: path } = project
      above.push(crumb({ title, path, icon, color }, this.plugin, 'overview', this.leaf))
    }
    this.header?.destroy()
    this.header = renderPageHeader(this.headerEl, this.native, {
      icon: project ? 'settings-2' : undefined,
      title: project ? t('project.settings') : t('common.project'),
      above
    })
  }

  private renderHeader(project: Project): void {
    const header = this.container.createDiv('pm-edit-header')
    const tile = header.createDiv({ cls: 'pm-overview-icon' })
    tile.style.setProperty('--pm-overview-tint', project.color)
    renderGlyph(tile, { icon: project.icon, color: project.color })
    const identity = header.createDiv('pm-overview-identity')
    identity.createDiv({ cls: 'pm-overview-title', text: project.title })
    identity.createDiv({ cls: 'pm-overview-subline', text: t('project.settings') })
    new ButtonComponent(header)
      .setButtonText(t('projectEdit.done'))
      .setCta()
      .onClick(safeAsync(() => this.plugin.router.openProjectOverview(project.filePath, this.leaf)))
  }

  /** The project's own days. What its tasks come to stands in for one that isn't set. */
  private drawDates(): void {
    const { project, datesEl: host } = this
    const ref = project && this.plugin.index.projectRef(project.filePath)
    if (!project || !host) return
    const span = ref ? this.plugin.index.spanOf(ref) : null
    const signature = JSON.stringify([project.start, project.due, span])
    if (signature === this.datesSignature) return
    this.datesSignature = signature
    host.empty()
    const row = (key: 'start' | 'due', label: string, fromTasks: string | undefined): HTMLElement => {
      const cell = createDiv('pm-prop-value')
      renderPropRow(host, label, () => cell)
      renderDateControl({
        container: cell,
        value: project[key] ?? '',
        emptyLabel: fromTasks ? t('project.dateFromTasks', { date: formatDateLong(fromTasks) }) : undefined,
        onChange: (value) => {
          const next = { start: project.start, due: project.due, [key]: value }
          if (next.start && next.due && next.start > next.due) {
            new Notice(t('project.datesReversed'))
            return
          }
          this.save({ [key]: value })
          this.drawDates()
        }
      })
      return cell
    }
    row('start', t('project.start'), span?.start)
    const due = row('due', t('project.due'), span?.finish)
    const over = overrunText(span)
    if (over) due.createSpan({ cls: 'pm-plan-late', text: over })
  }

  private renderGeneral(project: Project): void {
    const section = this.section(t('projectEdit.general'))
    const props = section.createDiv('pm-edit-props')

    renderPropRow(props, t('projectEdit.name'), () => {
      const cell = createDiv('pm-prop-value')
      renderInputControl({
        container: cell,
        value: project.title,
        placeholder: t('project.namePlaceholder'),
        onChange: (value) => {
          const title = value.trim()
          if (!title || title === project.title) return
          this.save({ title })
          this.render()
          refreshTabTitle(this.leaf)
        }
      })
      return cell
    })

    renderPropRow(props, t('project.icon'), () => {
      const cell = createDiv('pm-prop-value')
      renderIconControl({
        container: cell,
        value: project.icon,
        color: project.color,
        onChange: (icon) => {
          this.save({ icon })
          this.render()
        }
      })
      return cell
    })

    renderPropRow(props, t('project.color'), () => {
      const cell = createDiv('pm-prop-value')
      const picker = cell.createEl('input', { type: 'color', cls: 'pm-color-custom' })
      picker.value = project.color
      picker.title = t('projectEdit.projectColor')
      picker.addEventListener('change', () => {
        this.save({ color: picker.value })
        this.render()
      })
      return cell
    })

    renderPropRow(props, t('project.parent'), () => {
      const cell = createDiv('pm-prop-value')
      const excluded = new Set([
        project.filePath,
        ...this.plugin.index.descendantRefs(project.filePath, true).map((ref) => ref.path)
      ])
      renderSelectControl({
        container: cell,
        value: project.parentPath ?? '',
        placeholder: t('common.noParent'),
        search: true,
        options: [
          { id: '', label: t('common.noParent') },
          ...this.plugin.index
            .projectRefs(true)
            .filter((ref) => !excluded.has(ref.path))
            .filter((ref) => ref.path === project.parentPath || !this.plugin.index.isArchived(ref.path))
            .map((ref) => ({ id: ref.path, label: ref.title, color: ref.color }))
        ],
        onChange: (path) => {
          this.save({ parentPath: path || undefined })
          this.render()
        }
      })
      return cell
    })

    renderPropRow(props, t('project.owners'), () => {
      const cell = createDiv('pm-prop-value')
      renderPersonPicker({
        container: cell,
        plugin: this.plugin,
        sourcePath: project.filePath,
        extra: () => [...project.teamMembers, ...collectAllAssignees(project.tasks)],
        addLabel: t('people.addOwner'),
        selected: () => project.owners ?? [],
        add: (value) => this.save({ owners: [...(project.owners ?? []), value] }),
        remove: (value) => this.save({ owners: (project.owners ?? []).filter((name) => name !== value) })
      })
      return cell
    })

    renderPropRow(props, t('project.members'), () => {
      const cell = createDiv('pm-prop-value')
      renderPersonPicker({
        container: cell,
        plugin: this.plugin,
        sourcePath: project.filePath,
        extra: () => collectAllAssignees(project.tasks),
        addLabel: t('people.addMember'),
        selected: () => project.teamMembers,
        add: (value) => this.save({ teamMembers: [...project.teamMembers, value] }),
        remove: (value) => this.save({ teamMembers: project.teamMembers.filter((name) => name !== value) })
      })
      return cell
    })

    this.datesEl = props.createDiv('pm-edit-props')
    this.datesSignature = ''
    this.drawDates()

    renderPropRow(props, t('common.archived'), () => {
      const cell = createDiv('pm-prop-value')
      const ancestor = this.plugin.index.ancestorRefs(project.filePath).find((ref) => ref.archived)
      if (!project.archived && ancestor) {
        cell.createSpan({ text: t('projectEdit.archivedWith', { title: ancestor.title }) })
        return cell
      }
      renderSelectControl({
        container: cell,
        value: project.archived ? 'yes' : 'no',
        options: [
          { id: 'no', label: t('common.no') },
          { id: 'yes', label: t('common.yes') }
        ],
        onChange: (id) => {
          this.save({ archived: id === 'yes' || undefined })
          this.render()
        }
      })
      return cell
    })

    const cell = createDiv('pm-prop-value')
    renderPropRow(props, t('common.description'), () => cell).addClass('pm-prop-row--top')
    const area = cell.createEl('textarea', { cls: 'pm-input pm-edit-desc' })
    area.placeholder = t('projectEdit.descriptionPlaceholder')
    area.value = project.description
    area.addEventListener('change', () => {
      this.save({ description: area.value })
    })
  }

  private renderTaskLayout(project: Project): void {
    const section = this.section(t('taskLayout.name'), t('taskLayout.hint'))
    const toggle = section.createEl('label', { cls: 'pm-status-toggle' })
    const own = project.config?.taskLayout
    new Checkbox(toggle).setChecked(!!own).onChange((on) => {
      const above = nearestTaskLayout(this.inheritedConfigs(project)) ?? this.plugin.settings.taskLayout
      this.patchConfig('taskLayout', on ? structuredClone(above) : undefined)
      this.render()
    })
    toggle.createSpan({ text: t('taskLayout.own') })
    if (own) {
      renderTaskLayoutEditor(section, own, this.plugin.store.configFor(project), (layout) =>
        this.patchConfig('taskLayout', layout)
      )
    }
  }

  private renderStatuses(project: Project): void {
    this.renderPaletteOverride<StatusConfig>({
      key: 'statuses',
      heading: t('settings.statuses.name'),
      hint: t('projectEdit.statusesHint'),
      toggleLabel: t('projectEdit.customStatuses'),
      addLabel: t('settings.statuses.add'),
      get: () => project.config?.statuses,
      set: (statuses) => this.patchConfig('statuses', statuses),
      copyGlobal: () =>
        (nearestPalette(this.inheritedConfigs(project), 'statuses') ?? this.plugin.settings.statuses).map((status) => ({
          ...status
        })),
      makeEntry: () => ({
        id: 'status-' + makeId().slice(0, 6),
        label: t('settings.statuses.newLabel'),
        color: DEFAULT_PALETTE_COLOR,
        icon: '',
        complete: false
      }),
      renderEditor: (container, statuses, onRemove) =>
        renderStatusListEditor(container, {
          statuses,
          onRemove,
          onChanged: () => this.save({ config: project.config })
        })
    })
  }

  private renderPriorities(project: Project): void {
    this.renderPaletteOverride<PriorityConfig>({
      key: 'priorities',
      heading: t('settings.priorities.name'),
      hint: t('projectEdit.prioritiesHint'),
      toggleLabel: t('projectEdit.customPriorities'),
      addLabel: t('settings.priorities.add'),
      get: () => project.config?.priorities,
      set: (priorities) => this.patchConfig('priorities', priorities),
      copyGlobal: () =>
        (nearestPalette(this.inheritedConfigs(project), 'priorities') ?? this.plugin.settings.priorities).map(
          (priority) => ({
            ...priority
          })
        ),
      makeEntry: () => ({
        id: 'priority-' + makeId().slice(0, 6),
        label: t('settings.priorities.newLabel'),
        color: DEFAULT_PALETTE_COLOR,
        icon: ''
      }),
      renderEditor: (container, priorities, onRemove) =>
        renderPriorityListEditor(container, {
          priorities,
          onRemove,
          onChanged: () => this.save({ config: project.config })
        })
    })
  }

  /**
   * Clears the way for this project's list to change, for sub-projects using it as well.
   * Answers false, with the list still in place, when the reader backs out.
   */
  private async clearRemoved(
    project: Project,
    key: PaletteKey,
    before: PaletteOption[],
    after: PaletteOption[] | undefined
  ): Promise<boolean> {
    return replaceBeforeRemoving(this.plugin, [{ key, path: project.filePath, before, after }], {
      ask: (groups) => askReplacements(this.app, groups),
      stage: async (_key, options) => {
        const own: PaletteOption[] = project.config?.[key] ?? []
        const added = options.filter((option) => !own.some((entry) => entry.id === option.id))
        if (!added.length) return
        await this.plugin.store.updateProject(project, { config: { ...project.config, [key]: [...own, ...added] } })
        await this.indexed(project.filePath, key, added)
      }
    })
  }

  /** Sub-projects read this project's list from the index, which hears of a save a moment later. */
  private async indexed(path: string, key: PaletteKey, options: PaletteOption[]): Promise<void> {
    const listed = (): boolean => {
      const own: PaletteOption[] = this.plugin.index.projectRef(path)?.config?.[key] ?? []
      return options.every((option) => own.some((entry) => entry.id === option.id))
    }
    for (let tries = 0; tries < 40 && !listed(); tries++) {
      await new Promise((resolve) => window.setTimeout(resolve, 50))
    }
  }

  private renderPaletteOverride<T extends PaletteOption>(opts: {
    key: PaletteKey
    heading: string
    hint: string
    toggleLabel: string
    addLabel: string
    get: () => T[] | undefined
    set: (items: T[] | undefined) => void
    copyGlobal: () => T[]
    makeEntry: () => T
    renderEditor: (container: HTMLElement, items: T[], onRemove: (item: T) => void) => void
  }): void {
    const { project } = this
    if (!project) return
    const section = this.section(opts.heading, opts.hint)
    const toggle = section.createEl('label', { cls: 'pm-status-toggle' })
    const checkbox = toggle.createEl('input', { type: 'checkbox' })
    checkbox.checked = !!opts.get()?.length
    toggle.createSpan({ text: opts.toggleLabel })

    const editor = section.createDiv('pm-settings-statuses')
    const footer = section.createDiv()
    const drawEditor = (): void => {
      editor.empty()
      footer.empty()
      const own = opts.get()
      if (!own?.length) {
        const chips = editor.createDiv('pm-palette-preview')
        for (const entry of opts.copyGlobal()) {
          new Chip(chips).setLabel(entry.label).setColor(entry.color).setVariant('solid').setDot()
        }
        return
      }
      opts.renderEditor(
        editor,
        own,
        safeAsync(async (item: T) => {
          const without = (): T[] => (opts.get() ?? []).filter((entry) => entry.id !== item.id)
          if (!(await this.clearRemoved(project, opts.key, own, without()))) return
          // Read again: the list may have been edited while the question was open.
          const left = without()
          if (left.length) opts.set(left)
          drawEditor()
        })
      )
      renderAddButton(footer, opts.addLabel, () => {
        own.push(opts.makeEntry())
        opts.set(own)
        drawEditor()
      })
    }
    checkbox.addEventListener(
      'change',
      safeAsync(async () => {
        const own = opts.get()
        if (checkbox.checked) opts.set(opts.copyGlobal())
        else if (own && (await this.clearRemoved(project, opts.key, own, undefined))) opts.set(undefined)
        // Backing out leaves the project with its own list, so the box says so again.
        checkbox.checked = !!opts.get()?.length
        drawEditor()
      })
    )
    drawEditor()
  }

  /** What the projects above this one override, root-most first. */
  private inheritedConfigs(project: Project): (ProjectConfig | undefined)[] {
    return this.plugin.index.ancestorRefs(project.filePath).map((ref) => ref.config)
  }

  /** Only a project with several parts has anything to share out. */
  private renderShares(project: Project): void {
    const ref = this.plugin.index.projectRef(project.filePath)
    if (!ref) return
    const parts = this.plugin.index.progressParts(ref)
    if (parts.length < 2) return
    const section = this.section(t('shares.heading'), t('shares.hint'))
    const rollup = this.plugin.store.configFor(project).progressRollup
    if (rollup !== 'weight') {
      section.createDiv({ cls: 'pm-overview-muted', text: t('shares.unused', { rollup: rollupLabels()[rollup] }) })
      return
    }
    renderShareBar(section, {
      parts,
      shares: project.config?.progressShares,
      onChange: (shares) => this.patchConfig('progressShares', shares)
    })
  }

  /** How the project's own top-level tasks share its progress. Redrawn when their notes change elsewhere. */
  private drawWeights(): void {
    const el = this.weightsEl
    const project = this.project
    const ref = project && this.plugin.index.projectRef(project.filePath)
    if (!project || !ref || !el?.isConnected || this.savingWeights) return
    // The index lists tasks as it found them; neighbours on the bar should be neighbours in the views.
    const order = new Map(project.tasks.map((task, i) => [task.id, i]))
    const place = (id: string): number => order.get(id) ?? order.size
    const tasks = this.plugin.index.weightedTasks(ref).sort((a, b) => place(a.id) - place(b.id))
    const rollup = this.plugin.index.progressRollupOf(ref)
    const signature = JSON.stringify([rollup, tasks])
    if (signature === this.weightsSignature) return
    this.weightsSignature = signature

    const focusable = '.pm-share-handle, input, button'
    const focused = [...el.querySelectorAll(focusable)].indexOf(activeDocument.activeElement as Element)
    el.empty()
    if (tasks.length < 2) return
    const section = renderCard(el, t('weights.heading'))
    if (rollup !== 'weight') {
      section.createDiv({ cls: 'pm-overview-muted', text: t('weights.unused', { rollup: rollupLabels()[rollup] }) })
      return
    }
    section.createDiv({ cls: 'pm-modal-hint', text: t('weights.hint') })
    renderWeightBar(section, {
      parts: tasks,
      weights: tasks.map((task) => task.weight),
      onChange: (weights) => {
        const changed = new Map(
          tasks.flatMap((task, i) => (task.weight === weights[i] ? [] : [[task.id, weights[i]] as const]))
        )
        tasks.forEach((task, i) => (task.weight = weights[i]))
        this.saveWeights(project, changed)
      },
      onEven: safeAsync(async () => {
        const fallback = this.plugin.store.configFor(project).defaultTaskWeight
        const ids = new Set(tasks.map((task) => task.id))
        const changed = new Map(
          flattenTasks(project.tasks)
            .filter(({ task }) => ids.has(task.id) && task.progressWeight !== evenWeight(task, fallback))
            .map(({ task }) => [task.id, evenWeight(task, fallback)] as const)
        )
        if (!changed.size) return
        if (!(await confirmDialog(this.app, tn('weights.evenConfirm', changed.size), t('shares.even')))) return
        this.saveWeights(project, changed)
      })
    })
    if (focused >= 0) el.querySelectorAll<HTMLElement>(focusable)[focused]?.focus()
  }

  private readonly saveWeights = safeAsync(async (project: Project, weights: Map<string, number | undefined>) => {
    if (!weights.size) return
    this.savingWeights++
    try {
      await this.plugin.store.updateTasks(project, [...weights.keys()], (task) => ({
        progressWeight: weights.get(task.id)
      }))
    } finally {
      this.savingWeights--
      this.drawWeights()
    }
  })

  private renderProgress(project: Project): void {
    const section = this.section(t('settings.progress.heading'), t('projectEdit.progressHint'))
    const props = section.createDiv('pm-edit-props')
    const inherited = resolveProgressRules(this.plugin.settings, this.inheritedConfigs(project))
    const from = (key: keyof ProgressRules, value: string): string =>
      t('progress.inherited', { value, source: ruleSource(this.plugin, project.filePath, key, false) })
    const patch = <K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K] | undefined): void => {
      this.patchConfig(key, value)
      this.render()
    }

    renderPropRow(props, t('progress.rollup'), () => {
      const cell = createDiv('pm-prop-value')
      const labels = rollupLabels()
      renderSelectControl({
        container: cell,
        value: project.config?.progressRollup ?? 'inherit',
        options: [
          { id: 'inherit', label: from('progressRollup', labels[inherited.progressRollup]) },
          ...PROGRESS_ROLLUPS.map((id) => ({ id, label: labels[id] }))
        ],
        onChange: (id) =>
          patch(
            'progressRollup',
            PROGRESS_ROLLUPS.find((known) => known === id)
          )
      })
      return cell
    })
    props.createDiv({ cls: 'pm-modal-hint', text: t('plan.durationNote') })
    renderPropRow(props, t('progress.defaultWeight'), () => {
      const cell = createDiv('pm-prop-value')
      renderRuleInput<number>({
        container: cell,
        value: project.config?.defaultTaskWeight,
        inherited: from('defaultTaskWeight', String(inherited.defaultTaskWeight)),
        rule: RULE_TEXT.weight,
        onChange: (value) => patch('defaultTaskWeight', value)
      })
      return cell
    })
    renderPropRow(props, t('progress.scale'), () => {
      const cell = createDiv('pm-prop-value')
      renderRuleInput<ProgressScale>({
        container: cell,
        value: project.config?.progressScale,
        inherited: from('progressScale', formatScale(inherited.progressScale)),
        rule: RULE_TEXT.scale,
        onChange: (value) => patch('progressScale', value)
      })
      return cell
    })
    renderPropRow(props, t('progress.ceiling'), () => {
      const cell = createDiv('pm-prop-value')
      renderRuleInput<number>({
        container: cell,
        value: project.config?.progressCeiling,
        inherited: from('progressCeiling', `${inherited.progressCeiling}%`),
        rule: RULE_TEXT.ceiling,
        onChange: (value) => patch('progressCeiling', value)
      })
      return cell
    })
    renderPropRow(props, t('progress.mode'), () => {
      const cell = createDiv('pm-prop-value')
      const labels = modeLabels()
      renderSelectControl({
        container: cell,
        value: project.config?.progressMode ?? 'inherit',
        options: [
          { id: 'inherit', label: from('progressMode', labels[inherited.progressMode]) },
          ...PROGRESS_MODES.map((id) => ({ id, label: labels[id] }))
        ],
        onChange: (id) =>
          patch(
            'progressMode',
            PROGRESS_MODES.find((known) => known === id)
          )
      })
      return cell
    })
    props.createDiv({ cls: 'pm-modal-hint', text: t('progress.modeDesc') })
    renderPropRow(props, t('progress.check'), () => {
      const cell = createDiv('pm-prop-value')
      renderRuleInput<number>({
        container: cell,
        value: project.config?.checkEvery,
        inherited: from('checkEvery', checkText(inherited.checkEvery)),
        rule: RULE_TEXT.check,
        onChange: (value) => patch('checkEvery', value)
      })
      return cell
    })
    props.createDiv({ cls: 'pm-modal-hint', text: t('progress.checkDesc') })
  }

  private renderThresholds(project: Project): void {
    const section = this.section(t('plan.thresholds'), t('plan.thresholdsHint'))
    renderThresholdFields(section.createDiv('pm-edit-props'), {
      plugin: this.plugin,
      own: project.config ?? {},
      above: this.plugin.index.ancestorRefs(project.filePath),
      onChange: (key, value) => {
        this.patchConfig(key, value)
        this.render()
      }
    })
  }

  /** Drawn by itself, so a baseline written or a task dated elsewhere shows without disturbing a field being typed in. */
  private drawBaseline(): void {
    const ref = this.project && this.plugin.index.projectRef(this.project.filePath)
    if (!ref || !this.baselineEl?.isConnected) return
    const signature = baselineSignature(this.plugin, ref)
    if (this.baselineEl.childElementCount && signature === this.baselineSignature) return
    this.baselineSignature = signature
    this.baselineEl.empty()
    renderBaselineCard(this.baselineEl, this.plugin, ref, this.leaf)
  }

  private renderBehavior(project: Project): void {
    const section = this.section(t('projectEdit.behavior'), t('projectEdit.behaviorHint'))
    const props = section.createDiv('pm-edit-props')
    const row = <K extends keyof ProjectConfig>(
      label: string,
      key: K,
      options: { value: NonNullable<ProjectConfig[K]>; label: string }[]
    ): void => {
      renderPropRow(props, label, () => {
        const cell = createDiv('pm-prop-value')
        const current = project.config?.[key]
        renderSelectControl({
          container: cell,
          value: current === undefined ? 'inherit' : String(options.findIndex((o) => o.value === current)),
          options: [
            { id: 'inherit', label: t('projectEdit.useGlobal') },
            ...options.map((option, i) => ({ id: String(i), label: option.label }))
          ],
          onChange: (id) => {
            this.patchConfig(key, id === 'inherit' ? undefined : options[Number(id)].value)
            this.render()
          }
        })
        return cell
      })
    }

    row(t('settings.defaultView.name'), 'defaultView', [
      ...PROJECT_PAGES.map((value) => ({ value, label: t(`views.${value}`) }))
    ])
    row(
      t('settings.priorityIcons.name'),
      'priorityIcons',
      Object.entries(priorityIconSetLabels()).map(([value, label]) => ({ value: value as PriorityIconSet, label }))
    )
    row(t('settings.autoSchedule.name'), 'autoSchedule', [
      { value: true, label: t('common.on') },
      { value: false, label: t('common.off') }
    ])
    row(t('settings.sameDay.name'), 'sameDayDependencies', [
      { value: true, label: t('common.on') },
      { value: false, label: t('common.off') }
    ])
    row(t('projectEdit.pullForward'), 'pullForwardOnEarlyFinish', [
      { value: true, label: t('common.on') },
      { value: false, label: t('common.off') }
    ])
    row(t('settings.autoArchiveDays.name'), 'autoArchiveDays', [
      { value: 0, label: t('projectEdit.never') },
      ...[7, 14, 30, 90].map((days) => ({ value: days, label: tn('projectEdit.afterDays', days) }))
    ])
    row(t('projectEdit.subtreeConnections'), 'showSubtreeConnections', [
      { value: true, label: t('common.show') },
      { value: false, label: t('common.hide') }
    ])
    row(t('projectEdit.lineBorders'), 'lineBorders', [
      { value: 'none', label: t('settings.lineBorders.none') },
      { value: 'horizontal', label: t('settings.lineBorders.horizontal') },
      { value: 'vertical', label: t('settings.lineBorders.vertical') },
      { value: 'both', label: t('settings.lineBorders.both') }
    ])
  }

  /**
   * The whole chain the project inherits from, nearest ancestor winning. Unfiltered: a
   * hidden field still needs a row to unhide, and an overridden one names its source.
   */
  private inheritedFields(project: Project): { field: CustomFieldDef; source: string }[] {
    const ancestors = this.plugin.index.ancestorRefs(project.filePath)
    return mergeById([
      this.plugin.settings.customFields.map((field) => ({
        id: field.id,
        field,
        source: t('projectEdit.vaultSettings')
      })),
      ...ancestors.map((ref) => ref.customFields.map((field) => ({ id: field.id, field, source: ref.title })))
    ])
  }

  private renderCustomFields(project: Project): void {
    const section = this.section(t('settings.customFields.name'), t('projectEdit.customFieldsHint'))

    const inherited = this.inheritedFields(project)
    const own = new Set(project.customFields.map((field) => field.id))
    const notOverridden = inherited.filter((entry) => !own.has(entry.field.id))
    if (notOverridden.length > 0) {
      section.createDiv({ cls: 'pm-section-sublabel', text: t('projectEdit.inherited') })
      const inheritedList = section.createDiv('pm-cf-list')
      for (const entry of notOverridden) this.renderInheritedField(inheritedList, project, entry.field, entry.source)
      section.createDiv({ cls: 'pm-section-sublabel', text: t('projectEdit.thisProject') })
    }

    const sourceById = new Map(inherited.map((entry) => [entry.field.id, entry.source]))
    renderCustomFieldListEditor(section.createDiv('pm-cf-list'), {
      fields: project.customFields,
      onChanged: () => this.save({ customFields: project.customFields }),
      redraw: () => this.render(),
      renderExtra: (row, field) => {
        const source = sourceById.get(field.id)
        if (source) {
          row.createSpan({ cls: 'pm-cf-source', text: t('projectEdit.overrides', { source }) })
          return
        }
        const twin = notOverridden.find((entry) => entry.field.name === field.name && entry.field.type === field.type)
        if (!twin) return
        new IconButton(row)
          .setIcon('git-merge')
          .setTooltip(t('projectEdit.mergeTooltip', { field: twin.field.name, source: twin.source }))
          .onClick(() => this.mergeIntoInherited(project, field, twin.field, twin.source))
      }
    })
  }

  /** Folds a field that duplicates an inherited one into it, values and all. */
  private readonly mergeIntoInherited = safeAsync(
    async (project: Project, own: CustomFieldDef, target: CustomFieldDef, source: string) => {
      const ok = await confirmDialog(
        this.app,
        t('projectEdit.mergeConfirm', { field: own.name, target: target.name, source }),
        t('projectEdit.merge')
      )
      if (!ok) return
      const taskIds = flattenTasks(project.tasks).map((flat) => flat.task.id)
      await this.plugin.store.updateTasks(project, taskIds, (task) => {
        if (!(own.id in task.customFields)) return null
        const { [own.id]: value, ...rest } = task.customFields
        return { customFields: target.id in rest ? rest : { ...rest, [target.id]: value } }
      })
      const index = project.customFields.findIndex((field) => field.id === own.id)
      if (index >= 0) project.customFields.splice(index, 1)
      await this.plugin.store.updateProject(project, { customFields: project.customFields })
      this.render()
    }
  )

  private renderInheritedField(container: HTMLElement, project: Project, field: CustomFieldDef, source: string): void {
    const hidden = project.config?.hiddenCustomFields ?? []
    const isHidden = hidden.includes(field.id)
    const row = container.createDiv('pm-cf-row pm-cf-row--inherited')
    row.toggleClass('pm-cf-row--hidden', isHidden)

    row.createSpan({ cls: 'pm-cf-name', text: field.name })
    row.createSpan({ cls: 'pm-cf-type', text: customFieldTypeLabels()[field.type] })
    row.createSpan({ cls: 'pm-cf-source', text: t('projectEdit.from', { source }) })

    new IconButton(row)
      .setIcon(isHidden ? 'eye-off' : 'eye')
      .setTooltip(t(isHidden ? 'projectEdit.showField' : 'projectEdit.hideField'))
      .onClick(() => {
        const next = isHidden ? hidden.filter((id) => id !== field.id) : [...hidden, field.id]
        this.patchConfig('hiddenCustomFields', next.length ? next : undefined)
        this.render()
      })

    new IconButton(row)
      .setIcon('pencil')
      .setTooltip(t('projectEdit.overrideField'))
      .onClick(() => {
        // Copied, not aliased: the definition belongs to the ancestor's indexed frontmatter.
        const copy: CustomFieldDef = { ...field }
        if (field.options) copy.options = [...field.options]
        project.customFields.push(copy)
        this.save({ customFields: project.customFields })
        this.render()
      })
  }

  private renderDangerZone(project: Project): void {
    const section = this.column.createDiv('pm-card pm-edit-danger')
    const text = section.createDiv('pm-edit-danger-text')
    text.createDiv({ cls: 'pm-edit-danger-title', text: t('project.delete') })
    text.createDiv({ cls: 'pm-modal-hint', text: t('projectEdit.deleteHint') })
    new ButtonComponent(section)
      .setButtonText(t('project.delete'))
      .setDestructive()
      .onClick(
        safeAsync(async () => {
          const ok = await confirmDialog(this.app, t('project.deleteConfirm', { title: project.title }))
          if (!ok) return
          await this.plugin.store.deleteProject(project)
          this.leaf.detach()
        })
      )
  }
}
