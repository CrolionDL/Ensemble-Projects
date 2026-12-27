import { withFieldShown } from './ViewFields'

/** What a task's page can show about it, in the order it starts out with. */
export const TASK_FIELDS = [
  'type',
  'status',
  'start',
  'priority',
  'due',
  'assignees',
  'progress',
  'mode',
  'links',
  'tags',
  'external',
  'distribution',
  'weight',
  'scale',
  'ceiling',
  'check',
  'thresholds',
  'customFields'
] as const
export type TaskField = (typeof TASK_FIELDS)[number]

/** The parts of the page under the fields. */
export const TASK_MODULES = ['description', 'subtasks', 'repeat', 'time'] as const
export type TaskModule = (typeof TASK_MODULES)[number]

/** The template of a task's page: what it shows, in order. Whatever isn't listed waits behind "Add property". */
export interface TaskLayout {
  fields: TaskField[]
  modules: TaskModule[]
  /** Where every part stands, the hidden ones too, once the template was arranged by hand. */
  order?: (TaskField | TaskModule)[]
}

const RARELY_SET: readonly TaskField[] = ['weight', 'scale', 'ceiling', 'check', 'thresholds']

export const DEFAULT_TASK_LAYOUT: TaskLayout = {
  fields: TASK_FIELDS.filter((field) => !RARELY_SET.includes(field)),
  modules: TASK_MODULES.filter((module) => module !== 'repeat')
}

/** Drops what it doesn't know. Undefined when it isn't a template at all. */
export function readTaskLayout(raw: unknown): TaskLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { fields, modules, order } = raw as Record<string, unknown>
  if (!Array.isArray(fields) || !Array.isArray(modules)) return undefined
  // Repeating was one of the fields before it had a section of its own.
  const sections = fields.includes('repeat')
    ? withFieldShown(known(TASK_MODULES, modules), 'repeat', TASK_MODULES)
    : modules
  return {
    fields: known(TASK_FIELDS, fields),
    modules: known(TASK_MODULES, sections),
    ...(Array.isArray(order) && { order: known([...TASK_FIELDS, ...TASK_MODULES], order) })
  }
}

/** Every one of `all` in its place: as `order` has them, and those it doesn't know where they start out. */
function everyPart<T extends TaskField | TaskModule>(all: readonly T[], shown: T[], order: TaskLayout['order']): T[] {
  const listed = order?.flatMap((id) => all.find((entry) => entry === id) ?? []) ?? []
  // A template edited elsewhere may show its parts in another order than the one kept.
  const agrees =
    shown.every((id) => listed.includes(id)) && listed.filter((id) => shown.includes(id)).join() === shown.join()
  return all.reduce((list, id) => (list.includes(id) ? list : withFieldShown(list, id, all)), agrees ? listed : shown)
}

/** All parts of a task's page, shown or not, where the template has them. */
export function layoutParts(layout: TaskLayout): TaskLayout {
  return {
    fields: everyPart(TASK_FIELDS, layout.fields, layout.order),
    modules: everyPart(TASK_MODULES, layout.modules, layout.order)
  }
}

function known<T extends string>(all: readonly T[], listed: unknown[]): T[] {
  return [...new Set(listed)].flatMap((id) => all.find((entry) => entry === id) ?? [])
}

/** The template's own entries, then those it leaves out that `wanted` asks for. Custom fields stay at the end. */
export function arrangeFields(layout: TaskLayout, wanted: (field: TaskField) => boolean): TaskField[] {
  const shown = [...layout.fields]
  const extra = TASK_FIELDS.filter((field) => !shown.includes(field) && wanted(field))
  shown.splice(shown.at(-1) === 'customFields' ? -1 : shown.length, 0, ...extra)
  return shown
}
