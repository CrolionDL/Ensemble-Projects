import { DEFAULT_TASK_LAYOUT, type TaskLayout } from './store/TaskLayout'
import type { CalendarColor, CalendarGrid, CalendarScale } from './store/CalendarLayout'
import type { HolidayRegion } from './store/WorkCalendar'
import type { ProgressShares } from './store/Shares'
import { today } from './dates'
import { t } from './i18n'
import type { TaskIndex } from './store/TaskIndex'

export type TaskStatus = string
export type TaskPriority = string
export type GanttGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year'
export type GanttWeekLabel = 'weekNumber' | 'dateRange' | 'both'
export const VIEW_MODES = ['table', 'gantt', 'kanban', 'calendar', 'matrix'] as const
export type ViewMode = (typeof VIEW_MODES)[number]
/** A milestone in a view: a row, bar or card like any task's, a line that divides the view at its date, or left out. */
export const MILESTONE_MODES = ['rows', 'lines', 'hidden'] as const
export type MilestoneMode = (typeof MILESTONE_MODES)[number]
/** Per view. One left out goes by the settings, and there by `rows`. */
export interface MilestoneModes extends Partial<Record<ViewMode, MilestoneMode>> {
  /** The same for the milestones of the project above the one the page is about. */
  parents?: Partial<Record<ViewMode, MilestoneMode>>
}
/** The pages of a project, in the order their tabs stand. */
export const PROJECT_PAGES = ['overview', 'table', 'gantt', 'kanban', 'calendar', 'matrix'] as const
export type ProjectPage = (typeof PROJECT_PAGES)[number]
/** The modes whose fields can be chosen, and which an exported page can show. */
/** The modes that show a choice of fields, in the order of their tabs. */
export const FIELD_MODES = ['table', 'gantt', 'kanban', 'calendar', 'matrix'] as const
export type FieldMode = (typeof FIELD_MODES)[number]
/** The modes an exported page has. */
export type ExportMode = Exclude<FieldMode, 'calendar' | 'matrix'>
export const GANTT_GRANULARITIES: GanttGranularity[] = ['day', 'week', 'month', 'quarter', 'year']
export type LineBorders = 'none' | 'horizontal' | 'vertical' | 'both'
export type DateBucket = 'overdue' | 'today' | 'this-week' | 'this-month'
export type SortDir = 'asc' | 'desc'
export type DueUrgency = 'normal' | 'near' | 'overdue'
export type TaskType = 'task' | 'milestone' | 'subtask'

export interface Recurrence {
  interval: 'daily' | 'weekly' | 'monthly' | 'yearly'
  every: number // e.g. every 2 weeks
  endDate?: string // YYYY-MM-DD
}

export interface TimeLog {
  date: string // YYYY-MM-DD
  hours: number
  note: string
}

export const CUSTOM_FIELD_TYPES = [
  'text',
  'number',
  'date',
  'select',
  'multiselect',
  'person',
  'checkbox',
  'url'
] as const

export const SORT_KEYS = ['title', 'status', 'priority', 'start', 'due', 'assignees', 'progress'] as const
export type SortKey = (typeof SORT_KEYS)[number]

/** One key of a sort; a view sorts by up to `MAX_SORT_RULES` of them, first rule first. */
export interface SortRule {
  key: SortKey
  dir: SortDir
}

export const MAX_SORT_RULES = 3

export interface CustomFieldDef {
  id: string
  name: string
  type: (typeof CUSTOM_FIELD_TYPES)[number]
  options?: string[] // for select / multiselect
  icon?: string // emoji or lucide icon name
  /** False keeps the field out of the filter picker. */
  filterable?: boolean
}

export interface Task {
  id: string
  title: string
  description: string
  type: TaskType // a milestone has zero duration
  status: TaskStatus
  priority: TaskPriority
  start: string // YYYY-MM-DD, empty string = unset
  due: string // YYYY-MM-DD, empty string = unset
  progress: number // 0-100
  completed: string // YYYY-MM-DD, empty string = not completed; stamped when status becomes complete
  assignees: string[]
  tags: string[]
  subtasks: Task[]
  dependencies: string[] // task IDs
  recurrence?: Recurrence
  timeEstimate?: number // hours
  /** Overrides of the project's progress rules. Absent inherits. */
  progressWeight?: number
  progressScale?: ProgressScale
  progressCeiling?: number
  progressMode?: ProgressMode
  checkEvery?: number
  /** YYYY-MM-DD, when its progress was last changed or found unchanged. Kept only where checks are asked for. */
  checkedOn?: string
  /** Overrides of the project's thresholds for telling how far behind is too far. Absent inherits. */
  attentionLag?: number
  delayedLag?: number
  attentionDays?: number | false
  delayedDays?: number | false
  /** Marks a milestone whose slipping puts its project under attention. */
  keyMilestone?: boolean
  /** May be named in reports for people outside the team. Off unless set. */
  external?: boolean
  /** The task in a project above that this one was handed down from, by id. */
  distributedFrom?: string
  timeLogs?: TimeLog[]
  customFields: Record<string, unknown>
  createdAt: string
  updatedAt: string
  filePath?: string // vault path to this task's .md file
  archived?: boolean // runtime only, derived from file location in Archive/ subfolder
}

export interface Project {
  id: string
  title: string
  description: string
  color: string // hex
  icon: string // emoji
  tasks: Task[]
  customFields: CustomFieldDef[]
  teamMembers: string[]
  /** Who answers for the project. Tasks handed down to it are theirs. */
  owners?: string[]
  createdAt: string
  updatedAt: string
  filePath: string // resolved vault path
  savedViews: SavedView[]
  /** Its own first and last day, YYYY-MM-DD. Without one, its tasks say. */
  start?: string
  due?: string
  /** The project this one sits under, resolved from its `parent` link. */
  parentPath?: string
  /** Kept out of lists, pickers and sweeps. Sub-projects follow their parent. */
  archived?: boolean
  /** Per-project overrides for the global settings. Absent fields inherit. */
  config?: ProjectConfig
  /** Not serialized. Rebuilt on load, maintained by the store's mutators. */
  taskIndex: TaskIndex
}

/** Tasks are excluded: they change through the task mutators, never a whole-project write. */
export type ProjectPatch = Partial<
  Pick<
    Project,
    | 'title'
    | 'description'
    | 'color'
    | 'icon'
    | 'customFields'
    | 'teamMembers'
    | 'owners'
    | 'savedViews'
    | 'start'
    | 'due'
    | 'config'
    | 'parentPath'
    | 'archived'
  >
>

export const FILTER_OPS = [
  'any',
  'none',
  'all',
  'empty',
  'not-empty',
  'contains',
  'not-contains',
  'eq',
  'ne',
  'gte',
  'lte',
  'between',
  'bucket',
  'checked',
  'unchecked'
] as const
export type FilterOp = (typeof FILTER_OPS)[number]

/**
 * One applied filter. `field` is a built-in field id or `cf:<id>` for a custom field.
 * `value` holds the ids an `any` / `none` / `all` compares against, the text of a
 * `contains`, the numbers of a number comparison, the bucket of a `bucket`, or the two
 * ends of a `between`: `YYYY-MM-DD` strings for a date, where an open end is empty, and
 * numbers for a number, where an open end is null.
 */
export interface FilterCondition {
  field: string
  op: FilterOp
  value?: string[] | string | (number | null)[]
}

/** Conditions combine with AND; the ids inside one condition with OR. */
export interface FilterState {
  conditions: FilterCondition[]
  showArchived: boolean
}

/** What a view shows: the saved filter plus the search text, which is never saved. */
export interface TaskQuery {
  filter: FilterState
  text: string
  /** Set by a view that leaves milestones out. Not a filter: it isn't counted or cleared as one. */
  hideMilestones?: boolean | ((milestone: Task) => boolean)
}

/** How one board column choice is arranged: the column ids in their order, and the ones hidden. */
export interface GroupColumns {
  order?: string[]
  hidden?: string[]
}

/**
 * What board columns stand for. `field` is a filter field id (`status`, `assignee`,
 * `cf:<id>`...). Column order and hidden columns are kept per field, so hiding a status
 * column leaves the priority columns alone.
 */
export interface GroupState {
  field: string
  /** What the headings in the table and beside the timeline stand for, a field or `none`. Left out, its projects. */
  table?: string
  hideEmpty?: boolean
  columns?: Record<string, GroupColumns>
}

/** Which fields one presentation shows, in order, and the widths in px the table's columns were dragged to. */
export interface FieldList {
  visible: string[]
  /** Written since tags have a column of their own, so a list without them hides them on purpose. */
  knowsTags?: true
  widths?: Record<string, number>
  /** Where every field stands, the hidden ones too, where that isn't where `visible` alone would put them. */
  order?: string[]
}

/** Per view mode. A mode left out shows its default fields. */
export type ViewFields = Partial<Record<FieldMode, FieldList>>

export const PROJECT_SORT_KEYS = ['title', 'progress', 'due'] as const
export type ProjectSortKey = (typeof PROJECT_SORT_KEYS)[number]

export interface ProjectSortRule {
  key: ProjectSortKey
  dir: SortDir
}

export const PROJECT_PROGRESS = ['not-started', 'in-progress', 'complete'] as const
export type ProjectProgress = (typeof PROJECT_PROGRESS)[number]

/** Values within one list match with OR; the lists combine with AND. An absent list matches every project. */
export interface ProjectListFilter {
  tags?: string[]
  progress?: ProjectProgress[]
}

export type ProjectGroupBy = 'none' | 'folder' | 'tag'

/** The columns the project list can show after the title, in their usual order. */
export const PROJECT_LIST_FIELDS = [
  'tasks',
  'timeline',
  'actual',
  'expected',
  'deviation',
  'state',
  'members',
  'due'
] as const
export type ProjectListField = (typeof PROJECT_LIST_FIELDS)[number]

/** The ones it shows until the reader picks. */
export const DEFAULT_PROJECT_LIST_FIELDS: readonly ProjectListField[] = PROJECT_LIST_FIELDS.slice(0, 6)

/** What the project list shows. Archived projects follow `PMSettings.showArchivedProjects`. */
export interface ProjectListState {
  filter: ProjectListFilter
  /** Empty keeps the order of the project tree. */
  sort: ProjectSortRule[]
  group: ProjectGroupBy
  /** The columns shown after the title, in order. Left out while the default ones show. */
  fields?: ProjectListField[]
  /** Where every column stands, the hidden ones too, once they were arranged by hand. */
  fieldOrder?: ProjectListField[]
  activeViewId: string | null
}

export interface ProjectListView {
  id: string
  name: string
  filter: ProjectListFilter
  sort: ProjectSortRule[]
  group: ProjectGroupBy
  /** Left out by a view saved before columns could be chosen, which then keeps whatever shows. */
  fields?: ProjectListField[]
  showArchived: boolean
  isDefault?: boolean
}

/** Days a timeline leaves out of its axis. Holidays are the days off of the work calendar. */
export interface NonWorkingDays {
  weekends?: boolean
  holidays?: boolean
}

export interface SavedView {
  id: string
  name: string
  filter: FilterState
  /** Empty keeps the order the tasks are stored in. */
  sort: SortRule[]
  /** The timeline's own sort. Left out, it keeps the stored order. */
  ganttSort?: SortRule[]
  group?: GroupState
  fields?: ViewFields
  viewMode?: ViewMode
  ganttGranularity?: GanttGranularity
  nonWorkingDays?: NonWorkingDays
  milestones?: MilestoneModes
  /** The view a scope opens with. At most one per scope. */
  isDefault?: boolean
}

/**
 * What a scope was last showing. While `activeSavedViewId` is set and these differ from
 * that view, the view has unsaved changes.
 */
export interface PerProjectFilter {
  filter: FilterState
  activeSavedViewId: string | null
  sort: SortRule[]
  ganttSort?: SortRule[]
  group: GroupState
  fields: ViewFields
  ganttGranularity: GanttGranularity
  nonWorkingDays: NonWorkingDays
  /** Only what was picked here; left out, the settings decide. */
  milestones?: MilestoneModes
}

export const STATUS_CATEGORIES = ['not-started', 'in-progress', 'done', 'cancelled'] as const
export type StatusCategory = (typeof STATUS_CATEGORIES)[number]

export const PROGRESS_ROLLUPS = ['weight', 'duration', 'average'] as const
export type ProgressRollup = (typeof PROGRESS_ROLLUPS)[number]

/** Typed in by hand, or growing evenly from the start date to the due date. */
export const PROGRESS_MODES = ['manual', 'by-date'] as const
export type ProgressMode = (typeof PROGRESS_MODES)[number]

/** A step in percent, or the exact levels a task can be set to. */
export type ProgressScale = number | number[]

/** How progress is entered and added up. Set globally, and per project down the parent chain. */
export interface ProgressRules {
  progressRollup: ProgressRollup
  /** The weight of a task that sets none. */
  defaultTaskWeight: number
  progressScale: ProgressScale
  /** The most an unfinished task can report. 100 turns it off. */
  progressCeiling: number
  progressMode: ProgressMode
  /** Days after which progress kept by hand should be looked at again. 0 never asks. */
  checkEvery: number
}

/**
 * When work counts as behind. A lag is in percentage points, expected minus actual, and a
 * delay in days after the planned finish; only going past a value triggers it. Set globally,
 * per project down the parent chain, and per task.
 */
export interface StateThresholds {
  attentionLag: number
  delayedLag: number
  /** Days are weighed for tasks only. False turns them off. */
  attentionDays: number | false
  delayedDays: number | false
}

export const STATE_THRESHOLDS = ['attentionLag', 'delayedLag', 'attentionDays', 'delayedDays'] as const

export interface StatusConfig {
  id: string
  label: string
  color: string
  icon: string
  complete: boolean
  /** Read through `statusCategory`, which fills it in for a palette that has none. */
  category?: StatusCategory
}

/** Overrides a project may set in its own file. An absent field falls back to the global settings. */
export interface ProjectConfig extends Partial<ProgressRules>, Partial<StateThresholds> {
  /** What each sub-project makes up of this project's progress, by project id. Not inherited. */
  progressShares?: ProgressShares
  statuses?: StatusConfig[]
  priorities?: PriorityConfig[]
  priorityIcons?: PriorityIconSet
  /** Inherited field ids this project leaves out. Its own fields are never listed. */
  hiddenCustomFields?: string[]
  /** The page the project opens on. */
  defaultView?: ProjectPage
  autoSchedule?: boolean
  pullForwardOnEarlyFinish?: boolean
  sameDayDependencies?: boolean
  autoArchiveDays?: number
  showSubtreeConnections?: boolean
  lineBorders?: LineBorders
  /** What a task's page shows. Sub-projects without one of their own go by it too. */
  taskLayout?: TaskLayout
}

/**
 * A project's config with every fallback applied. Views and modals read this rather
 * than the global settings, so another task source can supply its own catalogs.
 */
export interface ResolvedProjectConfig extends ProgressRules {
  statuses: StatusConfig[]
  priorities: PriorityConfig[]
  priorityIcons: PriorityIconSet
  customFields: CustomFieldDef[]
  defaultView: ViewMode
  autoSchedule: boolean
  pullForwardOnEarlyFinish: boolean
  sameDayDependencies: boolean
  autoArchiveDays: number
  showSubtreeConnections: boolean
  lineBorders: LineBorders
  /** Left out of an exported page, which has no task pages. */
  taskLayout?: TaskLayout
  /** See `ProgressContext`. */
  copiesProgress?: (taskId: string) => number | null
}

export interface PriorityConfig {
  id: TaskPriority
  label: string
  color: string
  icon: string
}

export type PriorityIconSet = 'chevrons' | 'signal' | 'arrows' | 'alerts' | 'none'

/** One icon per rank, highest priority first. Ranks past the fifth carry no icon. */
export const PRIORITY_ICON_SETS: Record<PriorityIconSet, string[]> = {
  chevrons: ['chevrons-up', 'chevron-up', 'equal', 'chevron-down', 'chevrons-down'],
  signal: ['signal', 'signal-high', 'signal-medium', 'signal-low', 'signal-zero'],
  arrows: ['arrow-up', 'arrow-up-right', 'arrow-right', 'arrow-down-right', 'arrow-down'],
  alerts: ['octagon-alert', 'triangle-alert', 'circle-alert', 'info', 'circle-small'],
  none: []
}

export function priorityIconSetLabels(): Record<PriorityIconSet, string> {
  return {
    chevrons: t('priorityIcons.chevrons'),
    signal: t('priorityIcons.signal'),
    arrows: t('priorityIcons.arrows'),
    alerts: t('priorityIcons.alerts'),
    none: t('priorityIcons.none')
  }
}

export interface PMSettings extends ProgressRules, StateThresholds {
  /** Where new projects are created. Projects are discovered vault-wide, wherever they live. */
  projectsFolder: string
  peopleFolder: string
  /** What a task's page shows, and in what order. */
  taskLayout: TaskLayout
  /** Folders discovery skips, for templates and archives holding pm-project notes. */
  excludedFolders: string[]
  defaultView: ViewMode
  ganttGranularity: GanttGranularity
  ganttWeekLabel: GanttWeekLabel
  /** Whether the timeline rules off its days, weeks or months from top to bottom. */
  ganttGridLines: boolean
  /** Whose public holidays are days off. */
  holidayRegion: HolidayRegion
  /** `YYYY-MM-DD` days off and working days set by hand, for the whole vault. */
  holidays: string[]
  workdays: string[]
  /** Whether the working days left take in today, and the due date itself. */
  countFirstDay: boolean
  countLastDay: boolean
  statuses: StatusConfig[]
  priorities: PriorityConfig[]
  /** How many priorities, counted from the highest, the four quadrants take as important. */
  importantRanks: number
  /** Days ahead within which a due date makes a task urgent there. */
  urgentDays: number
  calendarScale: CalendarScale
  /** How several months stand on one page: columns by rows. */
  calendarGrid: CalendarGrid
  calendarColor: CalendarColor
  /** Whether the calendar draws a task from its start to its due date, or on its due date alone. */
  calendarSpans: boolean
  /** Whether the calendar lists the tasks without a date beside it. */
  calendarUndated: boolean
  /** Icons for priorities that don't carry their own. */
  priorityIcons: PriorityIconSet
  /** Task properties every project starts with. A project adds to these, or overrides one by id. */
  customFields: CustomFieldDef[]
  globalTeamMembers: string[]
  notificationsEnabled: boolean
  notificationLeadDays: number
  /** Days after completion before a task moves to its project's archive. 0 turns it off. */
  autoArchiveDays: number
  /** The day the archive sweep last ran, so it runs at most once a day. */
  lastAutoArchiveDate: string
  /** The day the reminders last came up by themselves, so they do at most once a day. */
  lastReminderDate: string
  autoSchedule: boolean
  pullForwardOnEarlyFinish: boolean
  /** Whether a dependent may start, or a milestone fall, on the day its predecessor ends. */
  sameDayDependencies: boolean
  /** Whether tasks handed down to sub-projects follow edits of the one they came from. */
  followSource: boolean
  showSubtreeConnections: boolean
  lineBorders: LineBorders
  showTagColors: boolean
  /** Size of the plugin's own interface, in percent. */
  uiScale: number
  /** Moment-style tokens for every date label. Empty follows the interface language. */
  dateFormat: string
  saveTaskOnClose: boolean
  taskEditorSurface: 'modal' | 'tab'
  /** Key shortcut to create or save tasks and projects. */
  editorSaveModifier: 'Shift' | 'Mod'
  /** Where a project link lands: its overview page or its tasks in the default view. */
  projectSurface: 'overview' | 'tasks'
  /** Keyed by scope key, e.g. `project:Projects/Roadmap.md`. */
  projectFilters: Record<string, PerProjectFilter>
  /** The fields a scope shows before it has an entry in `projectFilters`. */
  defaultFields: ViewFields
  /** How views show milestones where nothing else was picked in them. */
  defaultMilestones: MilestoneModes
  /**
   * By project path, or '' for the page of all projects: the projects ticked to show there,
   * and whether the project's own sub-projects are left out.
   */
  projectSets: Record<string, { added?: string[]; alone?: boolean }>
  /** Saved views for a scope covering several projects, which has no file to keep them in. */
  scopeViews: Record<string, SavedView[]>
  /** Collapsed task ids per project path. Lives here so a toggle doesn't rewrite task files. */
  collapsedTasks: Record<string, string[]>
  /** Paths of projects whose sub-projects are collapsed in the project list. */
  collapsedProjects: string[]
  /** Paths of projects whose sub-projects are folded in the weekly deviation. */
  collapsedHeat: string[]
  /** Whether the project list shows archived projects. */
  showArchivedProjects: boolean
  projectList: ProjectListState
  projectListViews: ProjectListView[]
  /** Dragged column widths of the project tables in px, by `project` or a `ProjectListField`. */
  projectColumnWidths: Record<string, number>
  /** A localhost HTTP and MCP server for other tools on this machine. Desktop only. */
  localApiEnabled: boolean
  localApiPort: number
  localApiToken: string
  /** Open the release notes in a tab after the plugin updates. */
  showReleaseNotes: boolean
  /** The plugin version that last ran, so an update can be told apart from a restart. */
  lastSeenVersion: string
}

export const DEFAULT_STATUSES: StatusConfig[] = [
  { id: 'todo', label: 'To Do', color: '#8a94a0', icon: '', complete: false },
  { id: 'in-progress', label: 'In Progress', color: '#8b72be', icon: '', complete: false },
  { id: 'blocked', label: 'Blocked', color: '#c47070', icon: '', complete: false },
  { id: 'review', label: 'In Review', color: '#b8a06b', icon: '', complete: false },
  { id: 'done', label: 'Done', color: '#79b58d', icon: '', complete: true },
  { id: 'cancelled', label: 'Cancelled', color: '#767491', icon: '', complete: true }
]

export const DEFAULT_PRIORITIES: PriorityConfig[] = [
  { id: 'critical', label: 'Critical', color: '#c47070', icon: '' },
  { id: 'high', label: 'High', color: '#b8a06b', icon: '' },
  { id: 'medium', label: 'Medium', color: '#8a94a0', icon: '' },
  { id: 'low', label: 'Low', color: '#79b58d', icon: '' }
]

/** The default palettes with their labels in the active language, for a vault that has none yet. */
export function defaultStatuses(): StatusConfig[] {
  const labels: Record<string, string> = {
    todo: t('status.todo'),
    'in-progress': t('status.inProgress'),
    blocked: t('status.blocked'),
    review: t('status.review'),
    done: t('status.done'),
    cancelled: t('status.cancelled')
  }
  return DEFAULT_STATUSES.map((status) => ({ ...status, label: labels[status.id] ?? status.label }))
}

export function defaultPriorities(): PriorityConfig[] {
  const labels: Record<string, string> = {
    critical: t('priority.critical'),
    high: t('priority.high'),
    medium: t('priority.medium'),
    low: t('priority.low')
  }
  return DEFAULT_PRIORITIES.map((priority) => ({ ...priority, label: labels[priority.id] ?? priority.label }))
}

/**
 * The band a vault's default local API port is drawn from. It sits clear of the numbers
 * other Obsidian plugins take by default, and below every operating system's ephemeral
 * range, so an outgoing connection can never be holding the port when the server starts.
 */
export const LOCAL_API_PORT_BASE = 27140
export const LOCAL_API_PORT_SPAN = 100

export const DEFAULT_SETTINGS: PMSettings = {
  projectsFolder: 'Projects',
  peopleFolder: 'People',
  taskLayout: DEFAULT_TASK_LAYOUT,
  excludedFolders: [],
  defaultView: 'table',
  ganttGranularity: 'week',
  ganttWeekLabel: 'weekNumber',
  ganttGridLines: true,
  holidayRegion: 'cn',
  holidays: [],
  workdays: [],
  countFirstDay: true,
  countLastDay: true,
  statuses: DEFAULT_STATUSES,
  priorities: DEFAULT_PRIORITIES,
  importantRanks: 2,
  urgentDays: 3,
  calendarScale: 'month',
  calendarGrid: '3x1',
  calendarColor: 'task',
  calendarSpans: false,
  calendarUndated: true,
  priorityIcons: 'chevrons',
  customFields: [],
  progressRollup: 'weight',
  defaultTaskWeight: 1,
  progressScale: 10,
  progressCeiling: 90,
  progressMode: 'manual',
  checkEvery: 0,
  attentionLag: 5,
  delayedLag: 10,
  attentionDays: false,
  delayedDays: false,
  globalTeamMembers: [],
  showSubtreeConnections: true,
  lineBorders: 'none',
  showTagColors: true,
  uiScale: 120,
  dateFormat: '',
  notificationsEnabled: true,
  notificationLeadDays: 2,
  autoArchiveDays: 0,
  lastAutoArchiveDate: '',
  lastReminderDate: '',
  autoSchedule: true,
  pullForwardOnEarlyFinish: false,
  sameDayDependencies: true,
  followSource: true,
  saveTaskOnClose: true,
  taskEditorSurface: 'modal',
  editorSaveModifier: 'Shift',
  projectSurface: 'overview',
  projectFilters: {},
  defaultFields: {},
  defaultMilestones: {},
  projectSets: {},
  scopeViews: {},
  collapsedTasks: {},
  collapsedProjects: [],
  collapsedHeat: [],
  showArchivedProjects: false,
  projectList: makeDefaultProjectList(),
  projectListViews: [],
  projectColumnWidths: {},
  localApiEnabled: false,
  localApiPort: LOCAL_API_PORT_BASE,
  localApiToken: '',
  showReleaseNotes: true,
  lastSeenVersion: ''
}

export function makeId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

export function makeTask(overrides: Partial<Task> = {}): Task {
  const now = new Date().toISOString()
  return {
    id: makeId(),
    title: t('task.newTitle'),
    description: '',
    type: 'task',
    status: 'todo',
    priority: 'medium',
    start: today().toString(),
    due: '',
    progress: 0,
    completed: '',
    assignees: [],
    tags: [],
    subtasks: [],
    dependencies: [],
    customFields: {},
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

export const DEFAULT_PROJECT_COLOR = '#8b72be'
export const DEFAULT_PALETTE_COLOR = '#8a94a0'
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
export const DEFAULT_PROJECT_ICON = '📋'

export function makeProject(title: string, filePath: string): Project {
  const now = new Date().toISOString()
  return {
    id: makeId(),
    title,
    description: '',
    color: DEFAULT_PROJECT_COLOR,
    icon: DEFAULT_PROJECT_ICON,
    tasks: [],
    customFields: [],
    teamMembers: [],
    createdAt: now,
    updatedAt: now,
    filePath,
    savedViews: [],
    taskIndex: new Map()
  }
}

export function makeDefaultProjectList(): ProjectListState {
  return { filter: {}, sort: [], group: 'none', activeViewId: null }
}

export function makeDefaultGroup(): GroupState {
  return { field: 'status' }
}

export function makeDefaultSort(): SortRule[] {
  return [{ key: 'status', dir: 'asc' }]
}

export function makeDefaultFilter(): FilterState {
  return { conditions: [], showArchived: false }
}
