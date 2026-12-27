import { sameValue } from './ViewState'
import type { CustomFieldDef, FieldList, ViewFields, FieldMode } from '../types'
import { t } from '../i18n'

/**
 * The built-in fields each presentation can show, in their default order: table columns,
 * what a board card carries, the text beside a timeline bar, and what a task shows in the
 * calendar and the quadrants. Custom fields follow as
 * `cf:<id>`. A board card names its `project` only while the view covers several, and its
 * `subtasks` puts each subtask on a card of its own. A table heads each project's rows instead.
 */
const BUILT_IN: Record<FieldMode, string[]> = {
  table: ['title', 'status', 'priority', 'tags', 'assignees', 'due', 'workdays', 'progress', 'time'],
  kanban: ['priority', 'description', 'time', 'tags', 'progress', 'project', 'assignees', 'due', 'subtasks'],
  gantt: ['title', 'assignees', 'progress', 'dates', 'status', 'priority'],
  calendar: ['title', 'status', 'project', 'priority', 'assignees', 'progress'],
  matrix: ['title', 'priority', 'due', 'project', 'assignees', 'status', 'progress', 'tags']
}

const HIDDEN_BY_DEFAULT: Record<FieldMode, ReadonlySet<string>> = {
  table: new Set(['workdays']),
  kanban: new Set(['description', 'subtasks']),
  gantt: new Set(['assignees', 'progress', 'dates', 'status', 'priority']),
  calendar: new Set(['priority', 'assignees', 'progress']),
  matrix: new Set(['status', 'progress', 'tags'])
}

/** A table shows custom fields until told otherwise; a card or a bar label only once asked. */
const CUSTOM_SHOWN_BY_DEFAULT: Record<FieldMode, boolean> = {
  table: true,
  kanban: false,
  gantt: false,
  calendar: false,
  matrix: false
}

export const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  status: 130,
  priority: 110,
  tags: 140,
  assignees: 140,
  due: 110,
  workdays: 120,
  progress: 120,
  time: 90
}
export const CUSTOM_COLUMN_WIDTH = 120

/** What decides which fields exist: the custom fields in scope, and whether it spans projects. */
export interface FieldCatalog {
  customFields: CustomFieldDef[]
  multi: boolean
}

export function availableFields(mode: FieldMode, catalog: FieldCatalog): string[] {
  const builtIn = BUILT_IN[mode].filter((id) => id !== 'project' || catalog.multi)
  return [...builtIn, ...catalog.customFields.map((cf) => `cf:${cf.id}`)]
}

export function defaultFields(mode: FieldMode, catalog: FieldCatalog): string[] {
  return availableFields(mode, catalog).filter((id) =>
    id.startsWith('cf:') ? CUSTOM_SHOWN_BY_DEFAULT[mode] : !HIDDEN_BY_DEFAULT[mode].has(id)
  )
}

/** The title names the task everywhere but on a board card, which always has it, so it can't be hidden or moved. */
export function isLockedField(mode: FieldMode, id: string): boolean {
  return id === 'title' && mode !== 'kanban'
}

/**
 * What `mode` shows, in order: the view's list without the fields that no longer exist,
 * or the defaults when it has none. A locked field always leads.
 */
export function shownFields(fields: ViewFields, mode: FieldMode, catalog: FieldCatalog): string[] {
  const available = availableFields(mode, catalog)
  const stored = fields[mode]?.visible
  let list = stored ? stored.filter((id) => available.includes(id)) : defaultFields(mode, catalog)
  // Tags used to sit under the title whatever the list said, so an older one still shows them.
  if (stored && mode === 'table' && !fields.table?.knowsTags && !list.includes('tags')) {
    list = withFieldShown(list, 'tags', available)
  }
  const locked = available.filter((id) => isLockedField(mode, id))
  return [...locked, ...list.filter((id) => !locked.includes(id))]
}

/** `shown` with `id` back where `order` puts it among them, so hiding a field and showing it again changes nothing. */
export function withFieldShown<T extends string>(shown: readonly T[], id: T, order: readonly T[]): T[] {
  const rank = order.indexOf(id)
  const at = shown.findIndex((other) => order.indexOf(other) > rank)
  return at === -1 ? [...shown, id] : [...shown.slice(0, at), id, ...shown.slice(at)]
}

/** Every field of `mode`, shown or not, where it was dragged to or starts out. The shown ones are in the order they show in. */
export function arrangedFields(fields: ViewFields, mode: FieldMode, catalog: FieldCatalog): string[] {
  return placeHidden(availableFields(mode, catalog), shownFields(fields, mode, catalog), fields[mode]?.order)
}

/** `shown` with the rest of `all` between them, as `order` has them if it agrees with `shown`, else as `all` does. */
export function placeHidden<T extends string>(all: readonly T[], shown: readonly T[], order?: readonly string[]): T[] {
  const listed = [...new Set(order)].flatMap((id) => all.find((entry) => entry === id) ?? [])
  const agrees = listed.filter((id) => shown.includes(id)).join() === shown.join()
  return all.reduce<T[]>(
    (list, id) => (list.includes(id) ? list : withFieldShown(list, id, all)),
    agrees && listed.length ? listed : [...shown]
  )
}

/** Shows `visible` out of `order`, which holds every field, and keeps that order only where it says something. */
export function setFields(
  fields: ViewFields,
  mode: FieldMode,
  catalog: FieldCatalog,
  order: string[],
  isVisible: (id: string) => boolean
): void {
  const list = (fields[mode] ??= { visible: [] })
  list.visible = order.filter(isVisible)
  if (mode === 'table') list.knowsTags = true
  delete list.order
  if (arrangedFields(fields, mode, catalog).join() !== order.join()) list.order = order
}

export function hiddenFields(fields: ViewFields, mode: FieldMode, catalog: FieldCatalog): string[] {
  const shown = shownFields(fields, mode, catalog)
  return availableFields(mode, catalog).filter((id) => !shown.includes(id))
}

/** A table column's width in px; the title takes what is left. */
export function columnWidth(fields: ViewFields, id: string): number | undefined {
  if (id === 'title') return undefined
  return fields.table?.widths?.[id] ?? DEFAULT_COLUMN_WIDTHS[id] ?? CUSTOM_COLUMN_WIDTH
}

/**
 * Drops a mode that shows its defaults at default widths, so a view whose fields were
 * changed and changed back compares equal to one never touched.
 */
export function tidyFields(fields: ViewFields, catalog: FieldCatalog): void {
  for (const mode of Object.keys(fields) as FieldMode[]) {
    const list = fields[mode] as FieldList
    if (list.widths && !Object.keys(list.widths).length) delete list.widths
    if (mode === 'table') list.knowsTags = true
    const shown = shownFields(fields, mode, catalog)
    const defaults = shownFields({}, mode, catalog)
    const isDefault = shown.length === defaults.length && shown.every((id, i) => id === defaults[i])
    if (isDefault && !list.widths && !list.order) Reflect.deleteProperty(fields, mode)
  }
}

/**
 * The board card fields a view had while "Show subtasks" and "Show description preview"
 * were settings of their own.
 */
export function legacyBoardFields(showSubtasks: boolean, showDescription: boolean): ViewFields {
  if (!showSubtasks && !showDescription) return {}
  const visible = BUILT_IN.kanban.filter(
    (id) =>
      !HIDDEN_BY_DEFAULT.kanban.has(id) ||
      (id === 'subtasks' && showSubtasks) ||
      (id === 'description' && showDescription)
  )
  return { kanban: { visible } }
}

/** A field's name as a column header or a row of the Fields popover shows it. */
export function viewFieldLabel(id: string, customFields: CustomFieldDef[]): string {
  if (id.startsWith('cf:')) return customFields.find((cf) => `cf:${cf.id}` === id)?.name ?? id.slice(3)
  switch (id) {
    case 'title':
      return t('columns.task')
    case 'project':
      return t('columns.project')
    case 'status':
      return t('columns.status')
    case 'priority':
      return t('columns.priority')
    case 'assignees':
      return t('columns.assignees')
    case 'due':
      return t('columns.due')
    case 'workdays':
      return t('columns.workdays')
    case 'progress':
      return t('columns.progress')
    case 'time':
      return t('columns.time')
    case 'tags':
      return t('taskForm.tags')
    case 'description':
      return t('fields.description')
    case 'subtasks':
      return t('fields.subtasks')
    case 'dates':
      return t('fields.dates')
    default:
      return id
  }
}

/** `fields` without the modes that are just as `defaults` has them, so those go on following it. */
export function ownFields(fields: ViewFields, defaults: ViewFields): ViewFields {
  const own = structuredClone(fields)
  for (const mode of Object.keys(own) as FieldMode[]) {
    if (sameValue(own[mode], defaults[mode])) Reflect.deleteProperty(own, mode)
  }
  return own
}
