import type { PMSettings } from '@dotpm/core'
import { type ScopeSpec, resolveScopePaths } from './ProjectScope'
import type { VaultIndex } from './VaultIndex'

/** The page of all projects has no path of its own to keep its choice under. */
export const ALL_PROJECTS = ''

/** Whose choice of projects a scope goes by, or nothing for one that lists its projects itself. */
export function projectSetKey(spec: ScopeSpec): string | null {
  if (spec.kind === 'project' || spec.kind === 'subtree') return spec.path
  return spec.kind === 'vault' ? ALL_PROJECTS : null
}

/** The projects ticked for a scope that aren't in it anyway: shown beside a project, or picked out of all of them. */
export function addedPaths(spec: ScopeSpec, settings: PMSettings, index: VaultIndex): string[] {
  const key = projectSetKey(spec)
  if (key === null) return []
  const added = settings.projectSets[key]?.added ?? []
  const own = new Set(key === ALL_PROJECTS ? [] : resolveScopePaths(spec, index))
  return added.filter((path) => !own.has(path) && index.projectRef(path) && !index.isArchived(path))
}

/** Every project a view shows: the scope's own, then the added ones. */
export function shownPaths(spec: ScopeSpec, settings: PMSettings, index: VaultIndex): string[] {
  const own = resolveScopePaths(spec, index)
  const added = addedPaths(spec, settings, index)
  if (!added.length || !own.length) return own
  return spec.kind === 'vault' ? own.filter((path) => added.includes(path)) : [...own, ...added]
}

/** Changes what is remembered for a project, dropping the entry once it says nothing. */
export function rememberProjectSet(
  settings: PMSettings,
  key: string,
  change: { added?: string[]; alone?: boolean }
): void {
  const { added = [], alone } = { ...settings.projectSets[key], ...change }
  if (added.length || alone) settings.projectSets[key] = { ...(added.length && { added }), ...(alone && { alone }) }
  else Reflect.deleteProperty(settings.projectSets, key)
}
