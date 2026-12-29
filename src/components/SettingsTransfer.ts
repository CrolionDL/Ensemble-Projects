import {
  type CustomFieldDef,
  type MessageKey,
  type PMSettings,
  type PriorityConfig,
  type ProgressScale,
  type StatusConfig,
  type ViewFields,
  CUSTOM_FIELD_TYPES,
  GANTT_GRANULARITIES,
  PRIORITY_ICON_SETS,
  PROGRESS_ROLLUPS,
  STATUS_CATEGORIES,
  VIEW_MODES,
  formatScale,
  hydrateFields,
  hydrateMilestones,
  type MilestoneModes,
  parsePlainDate,
  readCeiling,
  readCheckEvery,
  readProgressMode,
  readColor,
  readScale,
  readTaskLayout,
  readWeight,
  t,
  tn,
  HOLIDAY_REGIONS
} from '@dotpm/core'

/** Marks the file as ours, so another plugin's JSON is refused rather than half read. */
export const TRANSFER_TYPE = 'ensemble-projects-settings'
export const TRANSFER_VERSION = 1

/**
 * What stays on this machine: the API's secret and switches, and where the reader left
 * off. A setting on neither list fails the type check in `READERS`, so a new one can't be
 * exported, or left out, by accident.
 */
type LocalKey =
  | 'localApiEnabled'
  | 'localApiPort'
  | 'localApiToken'
  | 'projectFilters'
  | 'scopeViews'
  | 'projectSets'
  | 'collapsedTasks'
  | 'collapsedProjects'
  | 'collapsedHeat'
  | 'showArchivedProjects'
  | 'projectList'
  | 'projectListViews'
  | 'projectColumnWidths'
  | 'calendarScale'
  | 'calendarGrid'
  | 'calendarColor'
  | 'calendarSpans'
  | 'calendarUndated'
  | 'lastAutoArchiveDate'
  | 'lastReminderDate'
  | 'lastSeenVersion'

export type TransferKey = Exclude<keyof PMSettings, LocalKey>
export type TransferValues = Partial<Pick<PMSettings, TransferKey>>

type Raw = Record<string, unknown>
const isRecord = (raw: unknown): raw is Raw => typeof raw === 'object' && raw !== null && !Array.isArray(raw)

const text = (raw: unknown): string | undefined => (typeof raw === 'string' ? raw : undefined)
const flag = (raw: unknown): boolean | undefined => (typeof raw === 'boolean' ? raw : undefined)
const oneOf =
  <T extends string>(known: readonly T[]) =>
  (raw: unknown): T | undefined =>
    known.find((value) => value === raw)
const within =
  (min: number, max: number) =>
  (raw: unknown): number | undefined =>
    typeof raw === 'number' && raw >= min && raw <= max ? raw : undefined

/** A whole number of days, or off. */
const dayLimit = (raw: unknown): number | false | undefined =>
  raw === false ? false : Number.isInteger(raw) ? within(0, 36500)(raw) : undefined

/** Every entry has to read; one that doesn't spoils the list. */
function listOf<T>(raw: unknown, read: (entry: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const values = raw.map(read)
  return values.every((value) => value !== undefined) ? values : undefined
}

const texts = (raw: unknown): string[] | undefined => listOf(raw, text)
const dates = (raw: unknown): string[] | undefined =>
  listOf(raw, (entry) => (typeof entry === 'string' && parsePlainDate(entry) ? entry : undefined))

function readOption(raw: unknown): PriorityConfig | undefined {
  if (!isRecord(raw)) return undefined
  const { id, label, color, icon = '' } = raw
  if (typeof id !== 'string' || !id || typeof label !== 'string' || typeof icon !== 'string') return undefined
  if (typeof color !== 'string' || !readColor(color)) return undefined
  return { id, label, color, icon }
}

function readStatus(raw: unknown): StatusConfig | undefined {
  const option = readOption(raw)
  if (!option || !isRecord(raw) || typeof raw.complete !== 'boolean') return undefined
  if (raw.category === undefined) return { ...option, complete: raw.complete }
  const category = STATUS_CATEGORIES.find((known) => known === raw.category)
  return category && { ...option, complete: raw.complete, category }
}

function readField(raw: unknown): CustomFieldDef | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id || typeof raw.name !== 'string') return undefined
  const type = CUSTOM_FIELD_TYPES.find((known) => known === raw.type)
  if (!type) return undefined
  const field: CustomFieldDef = { id: raw.id, name: raw.name, type }
  if (raw.options !== undefined) {
    const options = texts(raw.options)
    if (!options) return undefined
    field.options = options
  }
  if (typeof raw.icon === 'string') field.icon = raw.icon
  if (typeof raw.filterable === 'boolean') field.filterable = raw.filterable
  return field
}

function withUniqueIds<T extends { id: string }>(entries: T[] | undefined, min: number): T[] | undefined {
  if (!entries || entries.length < min) return undefined
  return new Set(entries.map((entry) => entry.id)).size === entries.length ? entries : undefined
}

/** How each exported setting is checked on the way in. Undefined refuses the value. */
const READERS: { [K in TransferKey]: (raw: unknown) => PMSettings[K] | undefined } = {
  projectsFolder: text,
  peopleFolder: text,
  excludedFolders: texts,
  projectSurface: oneOf(['overview', 'tasks']),
  defaultView: oneOf(VIEW_MODES),
  taskEditorSurface: oneOf(['modal', 'tab']),
  taskLayout: readTaskLayout,
  saveTaskOnClose: flag,
  editorSaveModifier: oneOf(['Shift', 'Mod']),
  showReleaseNotes: flag,
  statuses: (raw) => withUniqueIds(listOf(raw, readStatus), 1),
  priorities: (raw) => withUniqueIds(listOf(raw, readOption), 1),
  customFields: (raw) => withUniqueIds(listOf(raw, readField), 0),
  globalTeamMembers: texts,
  progressRollup: oneOf(PROGRESS_ROLLUPS),
  defaultTaskWeight: readWeight,
  progressScale: readScale,
  progressCeiling: readCeiling,
  progressMode: readProgressMode,
  checkEvery: readCheckEvery,
  attentionLag: within(0, 100),
  delayedLag: within(0, 100),
  attentionDays: dayLimit,
  delayedDays: dayLimit,
  autoSchedule: flag,
  pullForwardOnEarlyFinish: flag,
  sameDayDependencies: flag,
  followSource: flag,
  autoArchiveDays: within(0, 36500),
  uiScale: within(50, 300),
  showTagColors: flag,
  dateFormat: text,
  importantRanks: within(1, 20),
  urgentDays: within(0, 60),
  priorityIcons: oneOf(Object.keys(PRIORITY_ICON_SETS) as (keyof typeof PRIORITY_ICON_SETS)[]),
  showSubtreeConnections: flag,
  lineBorders: oneOf(['none', 'horizontal', 'vertical', 'both']),
  ganttGranularity: oneOf(GANTT_GRANULARITIES),
  ganttWeekLabel: oneOf(['weekNumber', 'dateRange', 'both']),
  ganttGridLines: flag,
  holidayRegion: oneOf(HOLIDAY_REGIONS),
  holidays: dates,
  workdays: dates,
  countFirstDay: flag,
  countLastDay: flag,
  defaultFields: (raw): ViewFields | undefined => (isRecord(raw) ? hydrateFields(raw) : undefined),
  defaultMilestones: (raw): MilestoneModes | undefined => (isRecord(raw) ? hydrateMilestones(raw) : undefined),
  notificationsEnabled: flag,
  notificationLeadDays: within(0, 365)
}

const LABELS: Record<TransferKey, MessageKey> = {
  projectsFolder: 'settings.projectsFolder.name',
  peopleFolder: 'settings.peopleFolder.name',
  excludedFolders: 'settings.excludedFolders.name',
  projectSurface: 'settings.projectSurface.name',
  defaultView: 'settings.defaultView.name',
  taskEditorSurface: 'settings.taskEditorSurface.name',
  taskLayout: 'taskLayout.name',
  saveTaskOnClose: 'settings.saveTaskOnClose.name',
  editorSaveModifier: 'settings.saveShortcut.name',
  showReleaseNotes: 'settings.showReleaseNotes.name',
  statuses: 'settings.statuses.name',
  priorities: 'settings.priorities.name',
  customFields: 'settings.customFields.name',
  globalTeamMembers: 'settings.teamMembers.name',
  progressRollup: 'progress.rollup',
  defaultTaskWeight: 'progress.defaultWeight',
  progressScale: 'progress.scale',
  progressCeiling: 'progress.ceiling',
  progressMode: 'progress.mode',
  checkEvery: 'progress.check',
  attentionLag: 'plan.attentionLag',
  delayedLag: 'plan.delayedLag',
  attentionDays: 'plan.attentionDays',
  delayedDays: 'plan.delayedDays',
  autoSchedule: 'settings.autoSchedule.name',
  pullForwardOnEarlyFinish: 'settings.pullForward.name',
  sameDayDependencies: 'settings.sameDay.name',
  followSource: 'settings.followSource.name',
  autoArchiveDays: 'settings.autoArchiveDays.name',
  uiScale: 'settings.uiScale.name',
  showTagColors: 'settings.showTagColors.name',
  dateFormat: 'settings.dateFormat.name',
  importantRanks: 'settings.importantRanks.name',
  urgentDays: 'settings.urgentDays.name',
  priorityIcons: 'settings.priorityIcons.name',
  showSubtreeConnections: 'settings.showSubtreeConnections.name',
  lineBorders: 'settings.lineBorders.name',
  ganttGranularity: 'settings.ganttGranularity.name',
  ganttWeekLabel: 'settings.ganttWeekLabel.name',
  ganttGridLines: 'timeline.gridLines',
  holidayRegion: 'workdays.region',
  holidays: 'transfer.holidays',
  workdays: 'transfer.workdays',
  countFirstDay: 'workdays.countFirst',
  countLastDay: 'workdays.countLast',
  defaultFields: 'transfer.defaultFields',
  defaultMilestones: 'settings.milestones.name',
  notificationsEnabled: 'settings.notificationsEnabled.name',
  notificationLeadDays: 'settings.notificationLeadDays.name'
}

const TRANSFER_KEYS = Object.keys(READERS) as TransferKey[]

export function serializeSettings(settings: PMSettings, pluginVersion: string): string {
  const values = Object.fromEntries(TRANSFER_KEYS.map((key) => [key, settings[key]]))
  const file = { type: TRANSFER_TYPE, version: TRANSFER_VERSION, pluginVersion, settings: values }
  return `${JSON.stringify(file, null, 2)}\n`
}

export type ParsedTransfer = { values: TransferValues; error?: undefined } | { error: string }

/** Reads a file back. One bad value refuses the whole file; a setting it doesn't mention keeps its value. */
export function parseTransfer(content: string): ParsedTransfer {
  let file: unknown
  try {
    file = JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch {
    return { error: t('transfer.notJson') }
  }
  if (!isRecord(file) || file.type !== TRANSFER_TYPE || !isRecord(file.settings)) {
    return { error: t('transfer.notOurs') }
  }
  if (typeof file.version !== 'number' || file.version > TRANSFER_VERSION) return { error: t('transfer.newer') }
  const raw = file.settings
  const present = TRANSFER_KEYS.filter((key) => Object.hasOwn(raw, key))
  if (!present.length) return { error: t('transfer.empty') }
  const values: TransferValues = {}
  const bad: string[] = []
  for (const key of present) {
    const value = READERS[key](raw[key])
    if (value === undefined) bad.push(t(LABELS[key]))
    else Object.assign(values, { [key]: value })
  }
  return bad.length ? { error: t('transfer.badValues', { names: bad.join(', ') }) } : { values }
}

export interface TransferChange {
  key: TransferKey
  label: string
  from: string
  to: string
}

const ownLabels = (): Record<string, string> => ({
  overview: t('settings.projectSurface.overview'),
  tasks: t('settings.projectSurface.tasks'),
  table: t('views.table'),
  gantt: t('views.gantt'),
  kanban: t('views.kanban'),
  calendar: t('views.calendar'),
  matrix: t('views.matrix'),
  modal: t('settings.taskEditorSurface.modal'),
  tab: t('settings.taskEditorSurface.tab')
})

function shown(key: TransferKey, value: unknown): string {
  if (key === 'progressScale') return formatScale(value as ProgressScale)
  if (typeof value === 'boolean') return t(value ? 'common.on' : 'common.off')
  if (Array.isArray(value)) return tn('transfer.items', value.length)
  if (typeof value === 'string') return ownLabels()[value] ?? (value || '—')
  return typeof value === 'number' ? String(value) : ''
}

/** What an import would change, as the reader would name it. */
export function transferChanges(current: PMSettings, values: TransferValues): TransferChange[] {
  return TRANSFER_KEYS.filter(
    (key) => key in values && JSON.stringify(sorted(values[key])) !== JSON.stringify(sorted(current[key]))
  ).map((key) => ({ key, label: t(LABELS[key]), from: shown(key, current[key]), to: shown(key, values[key]) }))
}

/** Objects compare whatever order their properties were written in. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted(value[key])])
  )
}
