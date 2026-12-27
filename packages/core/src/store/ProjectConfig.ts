import type { CustomFieldDef, PMSettings, Project, ProjectConfig, ResolvedProjectConfig, Task } from '../types'
import { DEFAULT_PALETTE_COLOR } from '../types'
import { resolveProgressRules } from './Progress'
import type { TaskLayout } from './TaskLayout'
import { flattenTasks } from './TaskTreeOps'

/**
 * The project's own overrides where defined, the global settings everywhere else. Values
 * tasks still use but neither list defines are appended, so nothing vanishes from a board
 * or picker. Read every palette through this, terminal-status checks included: an
 * overridden status carries its own `complete` flag.
 *
 * `ancestorFields` runs root-most first: custom fields resolve down that chain rather
 * than by a single override. `ancestorConfigs` runs the same way: palettes and progress
 * rules come from the nearest project that sets them.
 */
export function resolveProjectConfig(
  project: Project,
  settings: PMSettings,
  ancestorFields: CustomFieldDef[][] = [],
  ancestorConfigs: (ProjectConfig | undefined)[] = []
): ResolvedProjectConfig {
  const config = project.config
  const chain = [...ancestorConfigs, config]
  return {
    ...resolveProgressRules(settings, chain),
    customFields: resolveCustomFields(project, settings, ancestorFields),
    statuses: withInUseExtras(
      nearestPalette(chain, 'statuses') ?? settings.statuses,
      settings.statuses,
      project,
      (task) => task.status,
      (id) => ({ id, label: id, color: DEFAULT_PALETTE_COLOR, icon: '', complete: false })
    ),
    priorities: withInUseExtras(
      nearestPalette(chain, 'priorities') ?? settings.priorities,
      settings.priorities,
      project,
      (task) => task.priority,
      (id) => ({ id, label: id, color: DEFAULT_PALETTE_COLOR, icon: '' })
    ),
    priorityIcons: config?.priorityIcons ?? settings.priorityIcons,
    defaultView: config?.defaultView && config.defaultView !== 'overview' ? config.defaultView : settings.defaultView,
    autoSchedule: config?.autoSchedule ?? settings.autoSchedule,
    pullForwardOnEarlyFinish: config?.pullForwardOnEarlyFinish ?? settings.pullForwardOnEarlyFinish,
    sameDayDependencies: config?.sameDayDependencies ?? settings.sameDayDependencies,
    autoArchiveDays: config?.autoArchiveDays ?? settings.autoArchiveDays,
    showSubtreeConnections: config?.showSubtreeConnections ?? settings.showSubtreeConnections,
    lineBorders: config?.lineBorders ?? settings.lineBorders,
    taskLayout: nearestTaskLayout(chain) ?? settings.taskLayout
  }
}

/** The task template of the nearest project defining one. `chain` runs root-most first. */
export function nearestTaskLayout(chain: (ProjectConfig | undefined)[]): TaskLayout | undefined {
  return [...chain].reverse().find((config) => config?.taskLayout)?.taskLayout
}

/** The palette of the nearest project defining one. `chain` runs root-most first. */
export function nearestPalette<K extends 'statuses' | 'priorities'>(
  chain: (ProjectConfig | undefined)[],
  key: K
): NonNullable<ProjectConfig[K]> | undefined {
  for (let i = chain.length - 1; i >= 0; i--) {
    const palette = chain[i]?.[key]
    if (palette?.length) return palette
  }
  return undefined
}

/** Later lists win on a repeated id, keeping the position the first one gave it. */
export function mergeById<T extends { id: string }>(lists: T[][]): T[] {
  const merged: T[] = []
  const positions = new Map<string, number>()
  for (const list of lists) {
    for (const entry of list) {
      const at = positions.get(entry.id)
      if (at === undefined) {
        positions.set(entry.id, merged.length)
        merged.push(entry)
      } else {
        merged[at] = entry
      }
    }
  }
  return merged
}

function resolveCustomFields(
  project: Project,
  settings: PMSettings,
  ancestorFields: CustomFieldDef[][]
): CustomFieldDef[] {
  const fields = mergeById([settings.customFields, ...ancestorFields, project.customFields])
  const hidden = project.config?.hiddenCustomFields
  if (!hidden?.length) return fields
  const own = new Set(project.customFields.map((field) => field.id))
  return fields.filter((field) => own.has(field.id) || !hidden.includes(field.id))
}

function withInUseExtras<T extends { id: string }>(
  own: T[],
  global: T[],
  project: Project,
  valueOf: (task: Task) => string,
  makeFallback: (id: string) => T
): T[] {
  const known = new Set(own.map((entry) => entry.id))
  let extras: T[] | null = null
  for (const { task } of flattenTasks(project.tasks)) {
    const id = valueOf(task)
    if (known.has(id)) continue
    known.add(id)
    extras ??= []
    extras.push(global.find((entry) => entry.id === id) ?? makeFallback(id))
  }
  return extras ? [...own, ...extras] : own
}
