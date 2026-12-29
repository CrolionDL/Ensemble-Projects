import type { App, Plugin, TAbstractFile } from 'obsidian'
import { TFile, normalizePath } from 'obsidian'
import {
  type Baseline,
  type CustomFieldDef,
  type PlanContext,
  type PlanStatus,
  type PMSettings,
  type ProgressContext,
  type ProgressRollup,
  type ProjectConfig,
  type StateThresholds,
  type StatusConfig,
  type TaskPlan,
  type TaskType,
  today,
  reaches,
  BASELINE_FRONTMATTER_KEY,
  FRONTMATTER_KEY,
  TASK_FRONTMATTER_KEY,
  countedTasks,
  customFieldList,
  delayDays,
  forecastFinish,
  hydrateBaseline,
  hydrateSnapshot,
  type StatusCategory,
  type ProgressRules,
  SNAPSHOT_FRONTMATTER_KEY,
  type WeekSnapshot,
  hydrateProjectConfig,
  readDay,
  isKeyMilestone,
  judge,
  liveTasks,
  milestonesExpected,
  milestonesProgress,
  nearestPalette,
  plannedDates,
  readCeiling,
  readThresholds,
  readWeight,
  resolveProgressRules,
  resolveThresholds,
  shareWeights,
  spanDays,
  statusCategory,
  taskPlan,
  tasksAbove,
  tasksExpected,
  tasksHavePlan,
  taskProgress,
  tasksByDate,
  checkDue,
  readCheckEvery,
  readProgressMode,
  type ProgressMode,
  type Weighted,
  categoryOf,
  tasksProgress,
  unbaselinedTasks,
  undatedTasks,
  weighedTasks,
  weightedAverage,
  stringList,
  dedupePeople,
  locale,
  DEFAULT_PROJECT_COLOR,
  readColor,
  t
} from '@dotpm/core'
import { folderOf, projectBaselineFolder, projectPathForTaskPath, resolveVaultLink } from './vaultFs'
import { isRefLink, refToId, refToPath } from './refs'
import { personKeyer } from './people'

export interface ProjectRef {
  path: string
  id: string
  title: string
  icon: string
  color: string
  teamMembers: string[]
  owners?: string[]
  /** Its own first and last day. Empty leaves them to its tasks. */
  start?: string
  due?: string
  /** The note's `tags` property, without the leading `#`. */
  tags: string[]
  /** The fields this project declares itself, before anything is inherited. */
  customFields: CustomFieldDef[]
  /** Where its `parent` link points, before cycles are taken out. Use `parentOf`. */
  parentPath: string | undefined
  /** The flag the note carries itself. A sub-project inherits its parent's; use `isArchived`. */
  archived: boolean
  /** What the project overrides itself, before anything is inherited. */
  config: ProjectConfig | undefined
  /** Days before a completed task is archived. Null inherits the global setting. */
  autoArchiveDays: number | null
}

export interface TaskRef extends Partial<StateThresholds> {
  id: string
  path: string
  projectId: string
  projectPath: string | null
  title: string
  status: string
  priority: string
  type: TaskType
  /** The task this one sits under, null at the top level. */
  parentId: string | null
  progress: number
  progressWeight: number | undefined
  progressCeiling: number | undefined
  progressMode?: ProgressMode
  checkEvery?: number
  checkedOn?: string
  keyMilestone?: boolean
  external?: boolean
  /** The task in a project above that this one was handed down from. */
  distributedFrom?: string
  start: string
  due: string
  completed: string
  dependencies: string[]
  assignees: string[]
  archived: boolean
  /** Hours across the note's time logs. */
  logged: number
  /** Hours estimated, 0 when the note sets none. */
  estimate: number
}

export interface ProjectTotals {
  /** Tasks in play. Cancelled ones are counted apart, and are neither open nor done. */
  total: number
  cancelled: number
  done: number
  overdue: number
  latestDue: string
  logged: number
  estimate: number
}

/** One slice of a parent project's progress. */
export interface ProgressPart {
  id: string
  path: string
  title: string
  color: string
  /** 0-100. Null when nothing in it counts, which leaves it out. */
  value: number | null
}

/** Where the tasks a milestone directly depends on stand, all together. */
export interface PredecessorSummary {
  done: number
  total: number
  /** Whole percents by task weight. 100 only once every one of them is done. */
  percent: number
  open: TaskRef[]
}

export interface WeightedTask {
  id: string
  title: string
  /** 0-100. */
  value: number
  weight: number
}

export interface ProjectRollup extends ProjectTotals {
  /** Weighted completion across the project and its sub-projects, 0-100 unrounded. */
  progress: number
}

/** A baseline and the note holding it. */
export interface BaselineRef extends Baseline {
  path: string
}

/** A weekly snapshot and the note holding it. */
export interface SnapshotRef extends WeekSnapshot {
  path: string
}

export interface KeyMilestone {
  task: TaskRef
  /** The date held against it: the baseline's, or its own when the baseline has none. */
  planned: string
  /** When it was reached, or is set to be as things stand. */
  forecast: string
  /** Days past the planned date, 0 when on time. Null without a planned date. */
  delayDays: number | null
  done: boolean
}

/** How a project stands against its plan, its sub-projects included. */
export interface ProjectPlan {
  asOf: string
  /** Null when none was set, and then nothing below but `actual` is filled in. */
  baseline: BaselineRef | null
  /** Percentages, 0-100 unrounded. Null when nothing in the project counts. */
  actual: number | null
  expected: number | null
  /** Actual minus expected, so negative is behind. */
  deviation: number | null
  state: PlanStatus
  /** The state the deviation alone gives, before a late key milestone raises it. */
  lagState: PlanStatus
  keyMilestones: KeyMilestone[]
  /** Counted by their current dates, because the baseline they belong to has none for them. */
  unbaselined: TaskRef[]
  /** Without a finish date anywhere, so they can be neither ahead nor behind. */
  undated: TaskRef[]
}

/** The days a project's dated work runs over, its sub-projects included. */
export interface ProjectSpan {
  start: string
  /** The last finish date: the baseline's where there is one, else the current one. */
  finish: string
  /** The last day anything finishes as things stand. */
  forecast: string
  /** Set where the project has a first or last day of its own, which then stands above. */
  own?: true
  /** Days its work runs past the last day set for it. */
  overrun?: number
}

type TaskNode = TaskRef & { subtasks: TaskNode[] }

/** What a project's tasks add up: how far they are, or how far they should be. */
type Measure = (tasks: TaskNode[], ref: ProjectRef) => { tasks: number | null; milestones: () => number | null }

function keyMilestones(tasks: TaskNode[], ctx: PlanContext): KeyMilestone[] {
  return liveTasks(tasks, ctx)
    .filter(isKeyMilestone)
    .map((task) => ({
      task,
      planned: plannedDates(task, ctx).due,
      forecast: forecastFinish(task, ctx),
      delayDays: delayDays(task, ctx),
      done: categoryOf(task, ctx) === 'done'
    }))
}

function str(raw: unknown, fallback = ''): string {
  return typeof raw === 'string' ? raw : fallback
}

function hours(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

function loggedHours(raw: unknown): number {
  if (!Array.isArray(raw)) return 0
  return raw.reduce<number>((sum, log) => sum + hours((log as { hours?: unknown } | null)?.hours), 0)
}

interface ProjectTree {
  parents: Map<string, string | null>
  children: Map<string, string[]>
  /** Projects archived themselves or through an ancestor. */
  archived: Set<string>
}

/** A project note dropped inside a project's task storage is task storage, not a project. */
function insideTaskFolder(path: string): boolean {
  const parts = path.split('/')
  parts.pop()
  return parts.some((segment) => segment.endsWith('_tasks'))
}

/**
 * Every `pm-project` and `pm-task` note in the vault, read from the metadata cache and
 * kept current by its events. Nothing here reads a file body, so a whole-vault sweep
 * costs one pass over frontmatter Obsidian has already parsed.
 *
 * This is what makes project location irrelevant: discovery is by frontmatter, and a
 * task's owning project is resolved here rather than by pattern-matching paths at each
 * call site.
 */
export class VaultIndex {
  private projects = new Map<string, ProjectRef>()
  private projectPathById = new Map<string, string>()
  private tasks = new Map<string, TaskRef>()
  private taskById = new Map<string, TaskRef>()
  private tasksByProject = new Map<string, Set<string>>()
  private baselines = new Map<string, BaselineRef>()
  private snapshots = new Map<string, SnapshotRef>()
  private changeHandlers = new Set<() => void>()
  private noteColors = new Map<string, string>()
  private colorHandlers = new Set<() => void>()
  private cachedTree: ProjectTree = { parents: new Map(), children: new Map(), archived: new Set() }
  private treeDirty = true
  private cachedDependents = new Map<string, string[]>()
  private cachedCopies = new Map<string, TaskRef[]>()
  private cachedById = new Map<string, TaskRef[]>()
  private dependentsDirty = true
  /** False until the first build, so a view can tell "none yet" from "none at all". */
  ready = false

  constructor(
    private app: App,
    private getSettings: () => PMSettings
  ) {}

  /** Call once, after the layout is ready. Safe to call again to recover from a bad state. */
  build(): void {
    this.projects.clear()
    this.noteColors.clear()
    this.projectPathById.clear()
    this.tasks.clear()
    this.taskById.clear()
    this.tasksByProject.clear()
    this.baselines.clear()
    this.snapshots.clear()
    this.treeDirty = true
    this.dependentsDirty = true
    for (const file of this.app.vault.getMarkdownFiles()) this.read(file)
    this.resolveUnowned()
    this.ready = true
    this.emitChange()
  }

  register(plugin: Plugin, onFirstResolve?: () => void): void {
    // On a cold start the metadata cache is still filling when the layout is ready, so
    // the first build can see an empty vault. 'resolved' is Obsidian saying it caught up;
    // after that, 'changed' keeps the index current on its own.
    const onResolved = this.app.metadataCache.on('resolved', () => {
      this.build()
      this.app.metadataCache.offref(onResolved)
      onFirstResolve?.()
    })
    plugin.registerEvent(onResolved)

    plugin.registerEvent(
      this.app.metadataCache.on('changed', (file) => {
        const color = this.noteColors.get(normalizePath(file.path))
        this.read(file)
        this.resolveUnowned()
        this.emitChange()
        if (this.noteColors.get(normalizePath(file.path)) !== color) this.emitColorChange()
      })
    )
    plugin.registerEvent(
      this.app.metadataCache.on('deleted', (file) => {
        if (this.forget(file.path)) this.emitChange()
        if (this.noteColors.delete(normalizePath(file.path))) this.emitColorChange()
      })
    )
    plugin.registerEvent(
      this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        const color = this.noteColors.get(normalizePath(oldPath))
        if (color !== undefined && file instanceof TFile) {
          this.noteColors.delete(normalizePath(oldPath))
          this.noteColors.set(normalizePath(file.path), color)
        }
        // The metadata cache is not keyed by the new path yet when this fires, and a
        // renamed folder reports nothing about the notes inside it, so whatever is already
        // indexed moves by path here rather than being read back from the cache.
        if (!(file instanceof TFile)) {
          if (this.rekeyFolder(oldPath, file.path)) this.emitChange()
          return
        }
        if (this.rekeyFile(oldPath, file.path)) {
          this.resolveUnowned()
          this.emitChange()
          return
        }
        this.read(file)
        this.resolveUnowned()
        if ([this.tasks, this.projects, this.baselines, this.snapshots].some((known) => known.has(file.path))) {
          this.emitChange()
        }
      })
    )
  }

  onChange(handler: () => void): () => void {
    this.changeHandlers.add(handler)
    return () => this.changeHandlers.delete(handler)
  }

  /** Fires when a note's `color` property changes, which is how a person's avatar color is set. */
  onNoteColorChange(handler: () => void): () => void {
    this.colorHandlers.add(handler)
    return () => this.colorHandlers.delete(handler)
  }

  /** Archived projects are left out unless asked for, so a list that forgets shows less, not more. */
  projectRefs(includeArchived = false): ProjectRef[] {
    const archived = this.tree().archived
    return [...this.projects.values()]
      .filter((ref) => includeArchived || !archived.has(ref.path))
      .sort((a, b) => a.title.localeCompare(b.title, locale()))
  }

  /** Projects with no parent, plus any whose parent link is broken or circular. */
  rootRefs(includeArchived = false): ProjectRef[] {
    const parents = this.tree().parents
    return this.projectRefs(includeArchived).filter((ref) => !parents.get(ref.path))
  }

  childRefs(path: string, includeArchived = false): ProjectRef[] {
    const { children, archived } = this.tree()
    const paths = children.get(normalizePath(path))
    if (!paths) return []
    return paths
      .filter((child) => includeArchived || !archived.has(child))
      .map((child) => this.projects.get(child))
      .filter((ref): ref is ProjectRef => ref !== undefined)
      .sort((a, b) => a.title.localeCompare(b.title, locale()))
  }

  /** Archived on its own note or through any ancestor. */
  isArchived(path: string): boolean {
    return this.tree().archived.has(normalizePath(path))
  }

  /** The effective parent: a link that resolves to a live project without closing a cycle. */
  parentOf(path: string): ProjectRef | null {
    const parent = this.tree().parents.get(normalizePath(path))
    return parent ? (this.projects.get(parent) ?? null) : null
  }

  /** Every ancestor, root-most first. */
  ancestorRefs(path: string): ProjectRef[] {
    const out: ProjectRef[] = []
    for (let parent = this.parentOf(path); parent; parent = this.parentOf(parent.path)) out.unshift(parent)
    return out
  }

  /** Every descendant, depth first. */
  descendantRefs(path: string, includeArchived = false): ProjectRef[] {
    const out: ProjectRef[] = []
    const walk = (from: string): void => {
      for (const child of this.childRefs(from, includeArchived)) {
        out.push(child)
        walk(child.path)
      }
    }
    walk(normalizePath(path))
    return out
  }

  /** A project's task totals, read from frontmatter without loading the project. */
  summary(ref: ProjectRef): ProjectTotals {
    const categories = new Map(this.statusesOf(ref).map((status) => [status.id, statusCategory(status)]))
    const now = today().toString()
    const totals: ProjectTotals = { total: 0, cancelled: 0, done: 0, overdue: 0, latestDue: '', logged: 0, estimate: 0 }
    for (const task of this.countableTasks(ref)) {
      const category = categories.get(task.status)
      totals.logged += task.logged
      if (category === 'cancelled') {
        totals.cancelled++
        continue
      }
      totals.total++
      totals.estimate += task.estimate
      const finished = category === 'done'
      if (finished) totals.done++
      if (!task.due) continue
      if (task.due > totals.latestDue) totals.latestDue = task.due
      if (task.due < now && !finished) totals.overdue++
    }
    return totals
  }

  /**
   * The same across a project and everything under it. A live project rolls up its live
   * sub-projects; an archived one rolls up the whole subtree.
   */
  rollupSummary(ref: ProjectRef): ProjectRollup {
    const totals = { ...this.summary(ref), progress: this.progressOf(ref) ?? 0 }
    for (const descendant of this.descendantRefs(ref.path, this.isArchived(ref.path))) {
      const summary = this.summary(descendant)
      totals.total += summary.total
      totals.cancelled += summary.cancelled
      totals.done += summary.done
      totals.overdue += summary.overdue
      totals.logged += summary.logged
      totals.estimate += summary.estimate
    }
    totals.latestDue = this.finishOf(ref)
    return totals
  }

  /** The last day planned for a project: its own due date, or else the latest under it. */
  finishOf(ref: ProjectRef): string {
    if (ref.due) return ref.due
    return this.childRefs(ref.path, this.isArchived(ref.path)).reduce((latest, child) => {
      const finish = this.finishOf(child)
      return finish > latest ? finish : latest
    }, this.summary(ref).latestDue)
  }

  /**
   * Weighted completion of a project, 0-100. A parent adds up its sub-projects by the
   * shares it gives them, and the tasks it holds directly count together as one more part.
   *
   * A project with no tasks yet is at 0. Null means nothing in it counts, because it is
   * all cancelled or weighted out, and the parent then leaves it out as well.
   */
  progressOf(ref: ProjectRef): number | null {
    return this.rollUp(ref, this.actualMeasure)
  }

  private actualMeasure: Measure = (tasks, ref) => {
    const ctx = this.progressContext(ref)
    return { tasks: tasksProgress(tasks, ctx), milestones: () => milestonesProgress(tasks, ctx) }
  }

  /** Adds up any measure over the same work and weights, so two of them can be compared. */
  private rollUp(ref: ProjectRef, measure: Measure): number | null {
    const ctx = this.progressContext(ref)
    if (!this.progressChildren(ref).length) {
      const tasks = this.progressTasks(ref)
      if (!tasks.length) return 0
      const own = measure(tasks, ref)
      return own.tasks ?? own.milestones()
    }
    const parts = this.partsOf(ref, measure)
    const shares = shareWeights(
      parts.map((part) => part.id),
      ref.config?.progressShares
    )
    const weightOf = (part: ProgressPart, i: number): number => {
      if (ctx.progressRollup === 'weight') return shares[i]
      if (ctx.progressRollup === 'average') return 1
      const child = part.id === ref.id ? null : this.projectRef(part.path)
      return this.projectSpan(child ? [child, ...this.descendantRefs(child.path)] : [ref])
    }
    return weightedAverage(
      parts.map((part, i) => ({ value: part.value ?? 0, weight: part.value === null ? 0 : weightOf(part, i) }))
    )
  }

  /** What a parent project's progress is made of. Its own tasks, when any count, go under its own id. */
  progressParts(ref: ProjectRef): ProgressPart[] {
    return this.partsOf(ref, this.actualMeasure)
  }

  private partsOf(ref: ProjectRef, measure: Measure): ProgressPart[] {
    const parts = this.progressChildren(ref).map((child) => ({
      id: child.id,
      path: child.path,
      title: child.title,
      color: child.color,
      value: this.rollUp(child, measure)
    }))
    const own = measure(this.progressTasks(ref), ref).tasks
    if (own === null) return parts
    return [...parts, { id: ref.id, path: ref.path, title: t('shares.ownTasks'), color: ref.color, value: own }]
  }

  private progressChildren(ref: ProjectRef): ProjectRef[] {
    return this.childRefs(ref.path, this.isArchived(ref.path))
  }

  /** Every baseline set for a project, oldest version first. They follow its id, not its path. */
  baselinesOf(ref: ProjectRef): BaselineRef[] {
    const home = projectBaselineFolder(this.app, ref.path)
    const byId = new Map<string, BaselineRef>()
    for (const baseline of this.baselines.values()) {
      if (baseline.projectId !== ref.id) continue
      // A folder copied on disk repeats its baselines; the project's own note speaks for them.
      if (byId.has(baseline.id) && folderOf(baseline.path) !== home) continue
      byId.set(baseline.id, baseline)
    }
    return [...byId.values()].sort((a, b) => a.version - b.version || a.createdAt.localeCompare(b.createdAt))
  }

  /** The baseline in force: the latest version. */
  currentBaseline(ref: ProjectRef): BaselineRef | null {
    return this.baselinesOf(ref).at(-1) ?? null
  }

  /**
   * How a project stands against its baseline at the end of a day, by default today. Only
   * the expected side looks at `asOf`: progress and dates are always the current ones.
   *
   * A sub-project is held to its own latest baseline. One without any still counts towards
   * its parent, by its tasks' current dates.
   */
  planOf(ref: ProjectRef, asOf: string = today().toString()): ProjectPlan {
    const plan: ProjectPlan = {
      asOf,
      baseline: this.currentBaseline(ref),
      actual: this.progressOf(ref),
      expected: null,
      deviation: null,
      state: 'no-baseline',
      lagState: 'no-baseline',
      keyMilestones: [],
      unbaselined: [],
      undated: []
    }
    if (!plan.baseline) return plan

    const contexts = new Map<string, PlanContext>()
    const contextOf = (project: ProjectRef): PlanContext => {
      const known = contexts.get(project.path) ?? this.planContext(project, asOf)
      contexts.set(project.path, known)
      return known
    }
    plan.expected = this.rollUp(ref, (tasks, project) => {
      const ctx = contextOf(project)
      return { tasks: tasksExpected(tasks, ctx), milestones: () => milestonesExpected(tasks, ctx) }
    })
    let planned = false
    for (const project of [ref, ...this.descendantRefs(ref.path, this.isArchived(ref.path))]) {
      const ctx = contextOf(project)
      const tasks = this.progressTasks(project)
      // An empty project counts as not started on both sides, which is a plan being kept.
      const empty = !tasks.length && !this.progressChildren(project).length
      if (empty || tasksHavePlan(tasks, ctx)) planned = true
      plan.unbaselined.push(...unbaselinedTasks(tasks, ctx))
      plan.undated.push(...undatedTasks(tasks, ctx))
      plan.keyMilestones.push(...keyMilestones(tasks, ctx))
    }

    plan.state = null
    plan.lagState = null
    if (plan.actual === null || plan.expected === null) return plan
    plan.deviation = plan.actual - plan.expected
    if (planned) plan.lagState = judge(-plan.deviation, null, this.thresholdsOf(ref))
    const late = plan.keyMilestones.some((milestone) => (milestone.delayDays ?? 0) > 0)
    plan.state = late && plan.lagState !== 'delayed' ? 'attention' : plan.lagState
    return plan
  }

  /** Its key milestones and those of its sub-projects, whether or not it has a baseline yet. */
  keyMilestonesOf(ref: ProjectRef, asOf: string = today().toString()): KeyMilestone[] {
    return [ref, ...this.descendantRefs(ref.path, this.isArchived(ref.path))].flatMap((project) =>
      keyMilestones(this.progressTasks(project), this.planContext(project, asOf))
    )
  }

  /** Every weekly snapshot holding a project, taken of it or of one above it, oldest first. */
  snapshotsOf(ref: ProjectRef): SnapshotRef[] {
    // A folder copied on disk repeats its snapshots.
    const byId = new Map<string, SnapshotRef>()
    for (const snapshot of this.snapshots.values()) {
      if (!byId.has(snapshot.id) && snapshot.projects.some((entry) => entry.id === ref.id)) {
        byId.set(snapshot.id, snapshot)
      }
    }
    return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  }

  categoryOf(ref: ProjectRef, task: TaskRef): StatusCategory {
    return categoryOf({ ...task, subtasks: [] }, this.progressContext(ref))
  }

  progressRulesOf(ref: ProjectRef): Pick<ProgressRules, 'progressRollup' | 'defaultTaskWeight' | 'progressCeiling'> {
    return this.progressContext(ref)
  }

  /** The project's own top-level tasks that carry weight in its progress, with how much each carries. */
  weightedTasks(ref: ProjectRef): WeightedTask[] {
    const ctx = this.progressContext(ref)
    return weighedTasks(this.progressTasks(ref), ctx).map(({ task, weight }) => ({
      id: task.id,
      title: task.title,
      value: taskProgress(task, ctx),
      weight
    }))
  }

  /** The top-level work a project is made of: its own tasks that count, milestones aside. */
  deliverablesOf(ref: ProjectRef): TaskRef[] {
    const counted = countedTasks(this.progressTasks(ref), this.progressContext(ref))
    return counted.filter((task) => task.type !== 'milestone')
  }

  progressRollupOf(ref: ProjectRef): ProgressRollup {
    return this.progressContext(ref).progressRollup
  }

  /** A project's own tasks without a finish date anywhere, whether or not it has a baseline yet. */
  undatedOf(ref: ProjectRef): TaskRef[] {
    return undatedTasks(this.progressTasks(ref), this.planContext(ref, today().toString()))
  }

  /**
   * The days a project runs over: those set for it, else those of its tasks and of the
   * projects under it. Null while nothing gives it a finish date.
   */
  spanOf(ref: ProjectRef, asOf: string = today().toString()): ProjectSpan | null {
    return this.spanUnder(ref, asOf, this.isArchived(ref.path))
  }

  private spanUnder(ref: ProjectRef, asOf: string, archived: boolean): ProjectSpan | null {
    const span: ProjectSpan = { start: '', finish: '', forecast: '' }
    const cover = (start: string, finish: string, forecast: string): void => {
      if (!span.start || start < span.start) span.start = start
      if (finish > span.finish) span.finish = finish
      if (forecast > span.forecast) span.forecast = forecast
    }
    const ctx = this.planContext(ref, asOf)
    for (const task of liveTasks(this.progressTasks(ref), ctx)) {
      // Subtasks speak for the task above them, as they do in its progress.
      if (weighedTasks(task.subtasks, ctx).length) continue
      const { basis, start, due } = plannedDates(task, ctx)
      if (basis === 'none') continue
      cover(start && start < due ? start : due, due, forecastFinish(task, ctx))
    }
    for (const child of this.childRefs(ref.path, archived)) {
      const under = this.spanUnder(child, asOf, archived)
      if (under) cover(under.start, under.finish, under.forecast)
    }
    if (ref.start || ref.due) span.own = true
    if (ref.due) {
      const late = span.forecast > ref.due ? spanDays(ref.due, span.forecast) - 1 : 0
      if (late) span.overrun = late
      span.finish = ref.due
      span.forecast ||= ref.due
    }
    if (!span.finish) return null
    span.start = ref.start || span.start || span.finish
    if (span.start > span.finish) span.start = span.finish
    return span
  }

  /** How each of a project's own tasks stands against its baseline, by task id. */
  taskPlans(ref: ProjectRef, asOf: string = today().toString()): Map<string, TaskPlan> {
    const ctx = this.planContext(ref, asOf)
    const judged = this.currentBaseline(ref) !== null
    const thresholds = this.thresholdsOf(ref)
    const roots = this.progressTasks(ref)
    const live = new Set(liveTasks(roots, ctx))
    const plans = new Map<string, TaskPlan>()
    const visit = (task: TaskNode): void => {
      const plan = taskPlan(task, ctx, thresholds)
      if (!judged || !live.has(task)) {
        Object.assign(plan, { expected: null, deviation: null, unbaselined: false })
        plan.state = judged ? null : 'no-baseline'
      }
      plans.set(task.id, plan)
      task.subtasks.forEach(visit)
    }
    roots.forEach(visit)
    return plans
  }

  /** The thresholds in force for a project, or for one of its tasks. */
  thresholdsOf(ref: ProjectRef, task?: Partial<StateThresholds>): StateThresholds {
    return resolveThresholds(this.getSettings(), [...this.configChain(ref), task])
  }

  /** The nearest project setting a threshold for `ref`, itself included. Null is the global setting. */
  thresholdSource(ref: ProjectRef, key: keyof StateThresholds): ProjectRef | null {
    return [ref, ...this.ancestorRefs(ref.path).reverse()].find((entry) => entry.config?.[key] !== undefined) ?? null
  }

  private planContext(ref: ProjectRef, asOf: string): PlanContext {
    const tasks = this.currentBaseline(ref)?.tasks ?? []
    return {
      ...this.progressContext(ref),
      baseline: new Map(tasks.map((task) => [task.id, task])),
      above: tasksAbove(this.progressTasks(ref)),
      asOf
    }
  }

  /** A project's own tasks that still have something left to do. */
  openTasks(ref: ProjectRef): TaskRef[] {
    const complete = this.completeStatuses(ref)
    return this.countableTasks(ref).filter((task) => !complete.has(task.status))
  }

  /** Unfinished tasks of the projects due by `days` from now, late ones included, earliest first. */
  openTasksDue(refs: ProjectRef[], days: number): { task: TaskRef; project: ProjectRef }[] {
    const until = today().add({ days }).toString()
    return refs
      .flatMap((project) => this.openTasks(project).map((task) => ({ task, project })))
      .filter(({ task }) => task.due !== '' && task.due <= until)
      .sort((a, b) => a.task.due.localeCompare(b.task.due) || a.task.title.localeCompare(b.task.title))
  }

  /** Tasks kept by hand whose progress is due to be looked at again, the longest left first. */
  checksDue(refs: ProjectRef[]): { task: TaskRef; project: ProjectRef; days: number; progress: number }[] {
    return refs
      .flatMap((project) => {
        const ctx = this.progressContext(project)
        return liveTasks(this.progressTasks(project), ctx).flatMap((task) => {
          const days = checkDue(task, ctx)
          return days === null ? [] : [{ task, project, days, progress: Math.round(taskProgress(task, ctx)) }]
        })
      })
      .sort((a, b) => b.days - a.days || a.task.title.localeCompare(b.task.title))
  }

  /** How many tasks behind a project's progress are reckoned from their dates, sub-projects included. */
  byDateCount(ref: ProjectRef): number {
    return [ref, ...this.descendantRefs(ref.path, this.isArchived(ref.path))].reduce(
      (sum, project) => sum + tasksByDate(this.progressTasks(project), this.progressContext(project)).length,
      0
    )
  }

  /** The palette a project uses, plus every global status it does not redefine. */
  statusesOf(ref: ProjectRef): StatusConfig[] {
    const global = this.getSettings().statuses
    const own = nearestPalette(this.configChain(ref), 'statuses')
    if (!own) return global
    const ids = new Set(own.map((status) => status.id))
    return [...own, ...global.filter((status) => !ids.has(status.id))]
  }

  /** The overrides from the root-most ancestor down to the project. */
  configChain(ref: ProjectRef): (ProjectConfig | undefined)[] {
    return [...this.ancestorRefs(ref.path), ref].map((entry) => entry.config)
  }

  private progressContext(ref: ProjectRef): ProgressContext {
    return {
      ...resolveProgressRules(this.getSettings(), this.configChain(ref)),
      statuses: this.statusesOf(ref),
      copiesProgress: (taskId) => this.copiesProgress(taskId)
    }
  }

  /** A project's tasks as a tree. A task whose parent is not among them stands at the top. */
  private progressTasks(ref: ProjectRef): TaskNode[] {
    const nodes = new Map<string, TaskNode>()
    for (const task of this.taskRefs(ref.path)) {
      // An archived task and its replacement can share an id; the live one speaks for both.
      if (nodes.has(task.id) && task.archived) continue
      nodes.set(task.id, { ...task, subtasks: [] })
    }
    const roots: TaskNode[] = []
    for (const node of nodes.values()) {
      const parent = node.parentId && node.parentId !== node.id ? nodes.get(node.parentId) : undefined
      if (parent) parent.subtasks.push(node)
      else roots.push(node)
    }
    return roots
  }

  /** Days from the first start to the last due date across the projects' counted work. */
  private projectSpan(refs: ProjectRef[]): number {
    let start = ''
    let due = ''
    for (const ref of refs) {
      for (const task of countedTasks(this.progressTasks(ref), this.progressContext(ref))) {
        const from = task.start || task.due
        if (from && (!start || from < start)) start = from
        if (task.due > due) due = task.due
      }
    }
    return spanDays(start, due)
  }

  projectRef(path: string): ProjectRef | null {
    return this.projects.get(normalizePath(path)) ?? null
  }

  projectPaths(includeArchived = false): string[] {
    return this.projectRefs(includeArchived).map((ref) => ref.path)
  }

  taskRefs(projectPath: string): TaskRef[] {
    const paths = this.tasksByProject.get(normalizePath(projectPath))
    if (!paths) return []
    const refs: TaskRef[] = []
    for (const path of paths) {
      const ref = this.tasks.get(path)
      if (ref) refs.push(ref)
    }
    return refs
  }

  /** Status ids with nothing left to do for a project, cancelled ones included. */
  completeStatuses(ref: ProjectRef): Set<string> {
    return new Set(
      this.statusesOf(ref)
        .filter((status) => status.complete)
        .map((status) => status.id)
    )
  }

  /** One task per id, archived ones left out, so counts match what the project's views show. */
  private countableTasks(ref: ProjectRef): TaskRef[] {
    const seen = new Set<string>()
    const tasks: TaskRef[] = []
    for (const task of this.taskRefs(ref.path)) {
      if (task.archived || seen.has(task.id)) continue
      seen.add(task.id)
      tasks.push(task)
    }
    return tasks
  }

  /**
   * A task anywhere in the vault. This is what lets a dependency point outside its own
   * project: ids are resolved here rather than inside one project's tree.
   */
  task(taskId: string): TaskRef | null {
    // Of two that shared the id, the one last read may be gone or have been given another.
    return this.taskById.get(taskId) ?? this.tasksWithId(taskId)[0] ?? null
  }

  /** Every note with this id: one, unless a note was copied and nobody has said which of them keeps it. */
  tasksWithId(taskId: string): TaskRef[] {
    this.dependentsMap()
    return this.cachedById.get(taskId) ?? []
  }

  taskAt(path: string): TaskRef | null {
    return this.tasks.get(normalizePath(path)) ?? null
  }

  /**
   * Adds up the tasks behind a list of dependencies, in whichever projects they sit. Each
   * goes by its own project's rules, and cancelled ones are left out. Null when none remain.
   */
  predecessorSummary(dependencies: string[]): PredecessorSummary | null {
    const trees = new Map<string, { ctx: ProgressContext; nodes: Map<string, TaskNode> }>()
    const treeOf = (project: ProjectRef) => {
      const known = trees.get(project.path)
      if (known) return known
      const nodes = new Map<string, TaskNode>()
      const visit = (node: TaskNode): void => {
        nodes.set(node.id, node)
        node.subtasks.forEach(visit)
      }
      this.progressTasks(project).forEach(visit)
      const tree = { ctx: this.progressContext(project), nodes }
      trees.set(project.path, tree)
      return tree
    }

    const items: (Weighted & { task: TaskRef; done: boolean })[] = []
    for (const id of new Set(dependencies)) {
      const task = this.task(id)
      const project = task?.projectPath ? this.projectRef(task.projectPath) : null
      if (!task || !project) continue
      const { ctx, nodes } = treeOf(project)
      const node = nodes.get(id)
      if (!node || !countedTasks([node], ctx).length) continue
      items.push({
        task,
        done: categoryOf(node, ctx) === 'done',
        value: taskProgress(node, ctx),
        weight: task.progressWeight ?? ctx.defaultTaskWeight
      })
    }
    if (!items.length) return null
    const open = items.filter((item) => !item.done).map((item) => item.task)
    const average = weightedAverage(items) ?? weightedAverage(items.map((item) => ({ ...item, weight: 1 }))) ?? 0
    return {
      done: items.length - open.length,
      total: items.length,
      percent: open.length ? Math.min(Math.round(average), 99) : 100,
      open
    }
  }

  /** The tasks handed down from this one, in whichever projects they are now. */
  copiesOf(taskId: string): TaskRef[] {
    this.dependentsMap()
    return this.cachedCopies.get(taskId) ?? []
  }

  /**
   * How far the tasks handed down from this one are together. One moved out from under its
   * project, or put away, is no longer part of its work. Null when none are.
   */
  copiesSummary(taskId: string): PredecessorSummary | null {
    const copies = this.copiesOf(taskId)
    const home = copies.length ? this.task(taskId)?.projectPath : null
    if (!home) return null
    const counted = copies.filter(
      ({ projectPath }) =>
        projectPath &&
        this.ancestorRefs(projectPath).some((ref) => ref.path === home) &&
        (!this.isArchived(projectPath) || this.isArchived(home))
    )
    return this.predecessorSummary(counted.map((copy) => copy.id))
  }

  copiesProgress(taskId: string): number | null {
    return this.copiesSummary(taskId)?.percent ?? null
  }

  allTaskRefs(): TaskRef[] {
    return [...this.tasks.values()]
  }

  /**
   * Tasks anywhere in the vault assigned to one person, keyed the way the assignee filter
   * keys them, so a person written as a link, an alias, or plain text all count once.
   */
  tasksForPerson(person: string): TaskRef[] {
    const keyOf = personKeyer(this.app)
    const wanted = keyOf(person)
    return [...this.tasks.values()].filter((ref) => ref.assignees.some((a) => keyOf(a) === wanted))
  }

  /** Everyone named by a task anywhere in the vault, one entry per person. */
  allAssignees(): string[] {
    const values: string[] = []
    for (const ref of this.tasks.values()) values.push(...ref.assignees)
    return dedupePeople(values, personKeyer(this.app))
  }

  /**
   * Would making `fromId` depend on `toId` close a cycle, following dependencies wherever
   * they lead? The graph spans projects, so a cycle can too.
   */
  wouldCreateCycle(fromId: string, toId: string): boolean {
    return reaches(this.dependentsMap(), fromId, toId)
  }

  /** Tasks anywhere in the vault that list this one as a dependency. */
  dependents(taskId: string): TaskRef[] {
    return [...this.tasks.values()].filter((ref) => ref.dependencies.includes(taskId))
  }

  /** Predecessor id -> ids of everything waiting on it, across every project. */
  dependentsMap(): Map<string, string[]> {
    if (!this.dependentsDirty) return this.cachedDependents
    const map = new Map<string, string[]>()
    const copies = new Map<string, TaskRef[]>()
    const byId = new Map<string, TaskRef[]>()
    for (const ref of this.tasks.values()) {
      const same = byId.get(ref.id)
      if (same) same.push(ref)
      else byId.set(ref.id, [ref])
      if (ref.distributedFrom) copies.set(ref.distributedFrom, [...(copies.get(ref.distributedFrom) ?? []), ref])
      for (const depId of ref.dependencies) {
        const list = map.get(depId)
        if (list) list.push(ref.id)
        else map.set(depId, [ref.id])
      }
    }
    this.cachedDependents = map
    this.cachedCopies = copies
    this.cachedById = byId
    this.dependentsDirty = false
    return map
  }

  /**
   * Task ids that notes in more than one project claim, id to every ref holding it.
   * This is what a project folder copied on disk looks like: the copy keeps every id
   * of the original. A repeated id inside one project doesn't count; an archived task
   * and its replacement can share one legitimately.
   */
  findTaskIdCollisions(): Map<string, TaskRef[]> {
    const byId = new Map<string, TaskRef[]>()
    for (const ref of this.tasks.values()) {
      if (!ref.projectPath) continue
      const list = byId.get(ref.id)
      if (list) list.push(ref)
      else byId.set(ref.id, [ref])
    }
    const collisions = new Map<string, TaskRef[]>()
    for (const [id, refs] of byId) {
      if (new Set(refs.map((ref) => ref.projectPath)).size > 1) collisions.set(id, refs)
    }
    return collisions
  }

  /**
   * Tasks of one project whose notes share an id, all of them in use: a note copied by hand
   * within its folder. An archived one beside the task that replaced it is no such thing.
   */
  findTaskIdClashes(projectPath?: string): TaskRef[][] {
    const byId = new Map<string, TaskRef[]>()
    for (const ref of this.tasks.values()) {
      if (!ref.projectPath || ref.archived || (projectPath && ref.projectPath !== projectPath)) continue
      const key = `${ref.projectPath}\n${ref.id}`
      const list = byId.get(key)
      if (list) list.push(ref)
      else byId.set(key, [ref])
    }
    return [...byId.values()].flatMap((refs) => {
      // One just renamed can be known by both paths for a moment.
      const there = refs.length > 1 ? refs.filter(({ path }) => this.app.vault.getAbstractFileByPath(path)) : []
      return there.length > 1 ? [there] : []
    })
  }

  /** Project ids more than one project note claims. */
  findProjectIdCollisions(): Map<string, ProjectRef[]> {
    const byId = new Map<string, ProjectRef[]>()
    for (const ref of this.projects.values()) {
      const list = byId.get(ref.id)
      if (list) list.push(ref)
      else byId.set(ref.id, [ref])
    }
    const collisions = new Map<string, ProjectRef[]>()
    for (const [id, refs] of byId) {
      if (refs.length > 1) collisions.set(id, refs)
    }
    return collisions
  }

  /** The project owning a task note, by location first and by its `projectId` when it moved. */
  projectPathForTask(taskPath: string): string | null {
    return this.tasks.get(normalizePath(taskPath))?.projectPath ?? this.resolveOwner(normalizePath(taskPath), '')
  }

  private read(file: TFile): void {
    const path = normalizePath(file.path)
    const cache = this.app.metadataCache.getFileCache(file)
    // No cache entry at all means Obsidian has not caught up with this path yet, which is
    // where a rename leaves it. Keep what is indexed rather than dropping the note.
    if (!cache) return
    this.forget(path)
    const color = readColor(cache.frontmatter?.color)
    if (color) this.noteColors.set(path, color)
    else this.noteColors.delete(path)
    if (this.isExcluded(path)) return
    const frontmatter = cache.frontmatter
    if (!frontmatter) return
    if (frontmatter[FRONTMATTER_KEY] === true && !insideTaskFolder(path)) this.addProject(path, file, frontmatter)
    else if (frontmatter[TASK_FRONTMATTER_KEY] === true) this.addTask(path, frontmatter)
    else if (frontmatter[BASELINE_FRONTMATTER_KEY] === true) {
      const baseline = hydrateBaseline(frontmatter, path)
      if (baseline) this.baselines.set(path, { ...baseline, path })
    } else if (frontmatter[SNAPSHOT_FRONTMATTER_KEY] === true) {
      const snapshot = hydrateSnapshot(frontmatter, path)
      if (snapshot) this.snapshots.set(path, { ...snapshot, path })
    }
  }

  private addProject(path: string, file: TFile, frontmatter: Record<string, unknown>): void {
    const config = hydrateProjectConfig(frontmatter.config)
    const ref: ProjectRef = {
      path,
      id: str(frontmatter.id, file.basename),
      title: str(frontmatter.title, file.basename),
      icon: str(frontmatter.icon, '\u{1F4CB}'),
      color: readColor(frontmatter.color) ?? DEFAULT_PROJECT_COLOR,
      teamMembers: stringList(frontmatter.teamMembers),
      owners: stringList(frontmatter.owners),
      start: readDay(frontmatter.start),
      due: readDay(frontmatter.due),
      tags: (typeof frontmatter.tags === 'string' ? frontmatter.tags.split(/[\s,]+/) : stringList(frontmatter.tags))
        .map((tag) => tag.replace(/^#/, ''))
        .filter(Boolean),
      customFields: customFieldList(frontmatter.customFields),
      parentPath: resolveVaultLink(this.app, frontmatter.parent, path),
      archived: frontmatter.archived === true,
      config,
      autoArchiveDays: config?.autoArchiveDays ?? null
    }
    this.projects.set(path, ref)
    this.projectPathById.set(ref.id, path)
    this.treeDirty = true
  }

  private addTask(path: string, frontmatter: Record<string, unknown>): void {
    const projectId = str(frontmatter.projectId)
    const ref: TaskRef = {
      id: str(frontmatter.id, path),
      path,
      projectId,
      projectPath: this.resolveOwner(path, projectId),
      title: str(frontmatter.title, t('common.untitled')),
      status: str(frontmatter.status, 'todo'),
      priority: str(frontmatter.priority, 'medium'),
      type: frontmatter.type === 'milestone' ? 'milestone' : frontmatter.type === 'subtask' ? 'subtask' : 'task',
      parentId: str(frontmatter.parentId) ? refToId(this.app, str(frontmatter.parentId), path) : null,
      progress: hours(frontmatter.progress),
      progressWeight: readWeight(frontmatter.progressWeight),
      progressCeiling: readCeiling(frontmatter.progressCeiling),
      progressMode: readProgressMode(frontmatter.progressMode),
      checkEvery: readCheckEvery(frontmatter.checkEvery),
      checkedOn: str(frontmatter.checkedOn) || undefined,
      ...readThresholds(frontmatter),
      ...(frontmatter.keyMilestone === true ? { keyMilestone: true } : {}),
      ...(frontmatter.external === true ? { external: true } : {}),
      ...(str(frontmatter.distributedFrom)
        ? { distributedFrom: refToId(this.app, str(frontmatter.distributedFrom), path) }
        : {}),
      start: str(frontmatter.start),
      due: str(frontmatter.due),
      completed: str(frontmatter.completed),
      dependencies: stringList(frontmatter.dependencies).map((raw) => refToId(this.app, raw, path)),
      assignees: stringList(frontmatter.assignees),
      archived: path.split('/').at(-2) === 'Archive',
      logged: loggedHours(frontmatter.timeLogs),
      estimate: hours(frontmatter.timeEstimate)
    }
    this.tasks.set(path, ref)
    this.taskById.set(ref.id, ref)
    this.dependentsDirty = true
    this.own(ref)
  }

  /**
   * Location wins: a task note lives in its project's `_tasks/` folder, which resolves
   * whatever order the files are indexed in. `projectId` covers a note moved out of it.
   */
  private resolveOwner(taskPath: string, projectRef: string): string | null {
    const byLocation = projectPathForTaskPath(taskPath)
    if (byLocation) return byLocation
    if (!projectRef) return null
    return isRefLink(projectRef)
      ? refToPath(this.app, projectRef, taskPath)
      : (this.projectPathById.get(projectRef) ?? null)
  }

  /** A task indexed before its project can only be placed once that project shows up. */
  private resolveUnowned(): void {
    for (const ref of this.tasks.values()) {
      if (ref.projectPath !== null) continue
      const owner = this.resolveOwner(ref.path, ref.projectId)
      if (!owner) continue
      ref.projectPath = owner
      this.own(ref)
    }
  }

  private own(ref: TaskRef): void {
    if (!ref.projectPath) return
    let bucket = this.tasksByProject.get(ref.projectPath)
    if (!bucket) {
      bucket = new Set()
      this.tasksByProject.set(ref.projectPath, bucket)
    }
    bucket.add(ref.path)
  }

  /** Moves an indexed note to its new path. False when the path held nothing indexed. */
  private rekeyFile(oldPath: string, newPath: string): boolean {
    const from = normalizePath(oldPath)
    const to = normalizePath(newPath)
    const project = this.projects.get(from)
    const task = this.tasks.get(from)
    const baseline = this.baselines.get(from)
    const snapshot = this.snapshots.get(from)
    if (!project && !task && !baseline && !snapshot) return false
    this.forget(from)
    if (this.isExcluded(to)) return true
    if (baseline) this.baselines.set(to, { ...baseline, path: to })
    if (snapshot) this.snapshots.set(to, { ...snapshot, path: to })
    if (project) {
      project.path = to
      this.projects.set(to, project)
      this.projectPathById.set(project.id, to)
      this.treeDirty = true
      this.reownTasks(from, to)
      return true
    }
    if (task) {
      task.path = to
      task.projectPath = this.resolveOwner(to, task.projectId)
      task.archived = to.split('/').at(-2) === 'Archive'
      this.tasks.set(to, task)
      this.taskById.set(task.id, task)
      this.own(task)
    }
    return true
  }

  /** Moves everything indexed under a renamed folder to its new path. */
  private rekeyFolder(oldPath: string, newPath: string): boolean {
    const from = normalizePath(oldPath) + '/'
    const to = normalizePath(newPath) + '/'
    const projects = [...this.projects.values()].filter((ref) => ref.path.startsWith(from))
    const tasks = [...this.tasks.values()].filter((ref) => ref.path.startsWith(from))
    const baselines = [...this.baselines.values()].filter((ref) => ref.path.startsWith(from))
    const snapshots = [...this.snapshots.values()].filter((ref) => ref.path.startsWith(from))
    if (!projects.length && !tasks.length && !baselines.length && !snapshots.length) return false
    for (const ref of baselines) {
      this.forget(ref.path)
      const path = to + ref.path.slice(from.length)
      this.baselines.set(path, { ...ref, path })
    }
    for (const ref of snapshots) {
      this.forget(ref.path)
      const path = to + ref.path.slice(from.length)
      this.snapshots.set(path, { ...ref, path })
    }
    // Projects first: a task's owner is resolved from the folder it now sits in.
    for (const ref of projects) {
      this.forget(ref.path)
      ref.path = to + ref.path.slice(from.length)
      this.projects.set(ref.path, ref)
      this.projectPathById.set(ref.id, ref.path)
      this.treeDirty = true
    }
    for (const ref of tasks) {
      this.forget(ref.path)
      ref.path = to + ref.path.slice(from.length)
      ref.projectPath = this.resolveOwner(ref.path, ref.projectId)
      ref.archived = ref.path.split('/').at(-2) === 'Archive'
      this.tasks.set(ref.path, ref)
      this.taskById.set(ref.id, ref)
      this.own(ref)
    }
    return true
  }

  /**
   * Task notes keep their own paths when their project note is renamed, so ownership has
   * to follow the project rather than wait for each of them to be read again.
   */
  private reownTasks(oldProjectPath: string, newProjectPath: string): boolean {
    const from = normalizePath(oldProjectPath)
    const to = normalizePath(newProjectPath)
    const bucket = this.tasksByProject.get(from)
    if (!bucket || !this.projects.has(to)) return false
    this.tasksByProject.delete(from)
    for (const taskPath of bucket) {
      const ref = this.tasks.get(taskPath)
      if (ref) ref.projectPath = to
    }
    this.tasksByProject.set(to, bucket)
    return true
  }

  /** Drops whatever was indexed at a path. Reports whether anything was. */
  private forget(path: string): boolean {
    const normalized = normalizePath(path)
    const task = this.tasks.get(normalized)
    if (task) {
      this.tasks.delete(normalized)
      if (this.taskById.get(task.id) === task) this.taskById.delete(task.id)
      if (task.projectPath) this.tasksByProject.get(task.projectPath)?.delete(normalized)
      this.dependentsDirty = true
      return true
    }
    const project = this.projects.get(normalized)
    if (project) {
      this.projects.delete(normalized)
      if (this.projectPathById.get(project.id) === normalized) this.projectPathById.delete(project.id)
      this.treeDirty = true
      return true
    }
    return this.baselines.delete(normalized) || this.snapshots.delete(normalized)
  }

  /**
   * Parent and child edges, with cycles taken out. A project whose ancestors lead back to
   * it is treated as a root, so a bad link costs the tree one edge rather than hanging it.
   */
  private tree(): ProjectTree {
    if (!this.treeDirty) return this.cachedTree
    const parents = new Map<string, string | null>()
    for (const [path, ref] of this.projects) {
      const parent = ref.parentPath ? normalizePath(ref.parentPath) : null
      parents.set(path, parent && parent !== path && this.projects.has(parent) ? parent : null)
    }
    for (const path of parents.keys()) {
      const seen = new Set([path])
      for (let current = parents.get(path); current; current = parents.get(current)) {
        if (seen.has(current)) {
          console.error(`[PM] Circular parent link on project ${path}; treating it as a root.`)
          parents.set(path, null)
          break
        }
        seen.add(current)
      }
    }
    const children = new Map<string, string[]>()
    for (const [path, parent] of parents) {
      if (!parent) continue
      const siblings = children.get(parent)
      if (siblings) siblings.push(path)
      else children.set(parent, [path])
    }
    const archived = new Set<string>()
    for (const [path, ref] of this.projects) {
      if (ref.archived) archived.add(path)
    }
    for (const path of parents.keys()) {
      for (let current = parents.get(path); current; current = parents.get(current)) {
        if (archived.has(current)) {
          archived.add(path)
          break
        }
      }
    }
    this.cachedTree = { parents, children, archived }
    this.treeDirty = false
    return this.cachedTree
  }

  private isExcluded(path: string): boolean {
    return this.getSettings().excludedFolders.some((folder) => {
      const normalized = normalizePath(folder)
      return normalized !== '' && (path === normalized || path.startsWith(normalized + '/'))
    })
  }

  private emitChange(): void {
    for (const handler of this.changeHandlers) handler()
  }

  private emitColorChange(): void {
    for (const handler of this.colorHandlers) handler()
  }
}
