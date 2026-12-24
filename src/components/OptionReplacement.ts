import { Notice } from 'obsidian'
import { type PriorityConfig, type Project, type StatusConfig, type Task, flattenTasks, t, tn } from '@dotpm/core'
import type PMPlugin from '#main'

export type PaletteKey = 'statuses' | 'priorities'
export type PaletteOption = StatusConfig | PriorityConfig

/** One option list about to change. No path means the vault's own; no list means it inherits. */
export interface PaletteEdit {
  key: PaletteKey
  path: string | null
  before: PaletteOption[] | undefined
  after: PaletteOption[] | undefined
}

/** Tasks left holding an option their project will no longer offer, and what it will offer instead. */
export interface ReplacementGroup {
  key: PaletteKey
  from: PaletteOption
  options: PaletteOption[]
  uses: { project: Project; archived: boolean; count: number }[]
}

type Host = Pick<PMPlugin, 'index' | 'store' | 'settings'>

const taskField = (key: PaletteKey): 'status' | 'priority' => (key === 'statuses' ? 'status' : 'priority')

export const groupCount = (group: ReplacementGroup): number => group.uses.reduce((sum, use) => sum + use.count, 0)

/** The list a project picks from on one side of the edit, and the project that sets it. */
function listFor(host: Host, edit: PaletteEdit, path: string, side: 'before' | 'after') {
  const self = host.index.projectRef(path)
  const chain = [...host.index.ancestorRefs(path), ...(self ? [self] : [])].reverse()
  for (const ref of chain) {
    const list = ref.path === edit.path ? edit[side] : ref.config?.[edit.key]
    if (list?.length) return { list, owner: ref.path }
  }
  return { list: vaultList(host, edit, side), owner: '' }
}

const vaultList = (host: Host, edit: PaletteEdit, side: 'before' | 'after'): PaletteOption[] =>
  (edit.path === null ? edit[side] : undefined) ?? host.settings[edit.key]

/**
 * What the edits would strand, archived projects and tasks included. A project with a list
 * of its own is only touched when a task of its uses a vault option that list leaves out,
 * since the vault is then all that still describes it.
 */
export async function planReplacements(host: Host, edits: PaletteEdit[]): Promise<ReplacementGroup[]> {
  const groups = new Map<string, ReplacementGroup>()
  for (const edit of edits) {
    const field = taskField(edit.key)
    const has = (list: PaletteOption[], id: string): boolean => list.some((option) => option.id === id)
    const vaultBefore = vaultList(host, edit, 'before')
    const vaultAfter = vaultList(host, edit, 'after')
    for (const ref of host.index.projectRefs(true)) {
      const before = listFor(host, edit, ref.path, 'before').list
      const after = listFor(host, edit, ref.path, 'after')
      const stranded = (id: string): boolean =>
        !has(after.list, id) && (has(before, id) || (has(vaultBefore, id) && !has(vaultAfter, id)))
      if (!host.index.taskRefs(ref.path).some((task) => stranded(task[field]))) continue
      const project = await host.store.loadProjectByPath(ref.path)
      if (!project) continue
      for (const { task } of flattenTasks(project.tasks)) {
        const id = task[field]
        const from = [...before, ...vaultBefore].find((option) => option.id === id)
        if (!from || !stranded(id)) continue
        const key = JSON.stringify([edit.key, id, after.owner])
        const group = groups.get(key) ?? { key: edit.key, from, options: after.list, uses: [] }
        groups.set(key, group)
        const use = group.uses.find((entry) => entry.project === project)
        if (use) use.count++
        else group.uses.push({ project, archived: host.index.isArchived(ref.path), count: 1 })
      }
    }
  }
  return [...groups.values()]
}

/** Moves every task onto the option picked for its group. Answers which projects could not be written. */
async function applyReplacements(
  host: Host,
  groups: ReplacementGroup[],
  picks: string[]
): Promise<{ replaced: number; failed: string[] }> {
  const byProject = new Map<Project, { field: 'status' | 'priority'; from: string; to: string }[]>()
  groups.forEach((group, i) => {
    for (const { project } of group.uses) {
      const moves = byProject.get(project) ?? []
      moves.push({ field: taskField(group.key), from: group.from.id, to: picks[i] })
      byProject.set(project, moves)
    }
  })
  let replaced = 0
  const failed: string[] = []
  for (const [project, moves] of byProject) {
    const patchOf = (task: Task): Partial<Task> | null => {
      const due = moves.filter((move) => task[move.field] === move.from)
      return due.length ? Object.fromEntries(due.map((move) => [move.field, move.to])) : null
    }
    const ids = flattenTasks(project.tasks)
      .filter(({ task }) => patchOf(task))
      .map(({ task }) => task.id)
    try {
      await host.store.updateTasks(project, ids, patchOf)
      replaced += ids.length
    } catch (e) {
      console.error(`[PM] Failed to replace options in "${project.title}":`, e)
      failed.push(project.title)
    }
  }
  return { replaced, failed }
}

export interface ReplacementFlow {
  /** One picked option id per group, or null to back out. */
  ask: (groups: ReplacementGroup[]) => Promise<string[] | null>
  /**
   * Offers picked options the list being edited doesn't have yet, before tasks move onto
   * them. Until it does, a finished status reads as unfinished and its completion dates go.
   */
  stage?: (key: PaletteKey, options: PaletteOption[]) => Promise<void>
}

/**
 * Clears the way for the edits: asks what replaces each option still in use and moves the
 * tasks over. False when the reader backed out or a project could not be written, and the
 * options then have to stay.
 */
export async function replaceBeforeRemoving(host: Host, edits: PaletteEdit[], flow: ReplacementFlow): Promise<boolean> {
  let total = 0
  // Asked again when tasks took up the option while the question was open.
  for (;;) {
    const groups = await planReplacements(host, edits)
    if (!groups.length) break
    const picks = await flow.ask(groups)
    if (!picks) return false
    for (const { key, before } of edits) {
      const picked = groups.flatMap((group, i) => {
        const option = group.options.find((entry) => entry.id === picks[i])
        return group.key === key && option ? [option] : []
      })
      const missing = picked.filter(
        (option, i) => !before?.some((entry) => entry.id === option.id) && picked.indexOf(option) === i
      )
      if (missing.length) await flow.stage?.(key, missing)
    }
    const { replaced, failed } = await applyReplacements(host, groups, picks)
    total += replaced
    if (failed.length) {
      new Notice(t('replace.failed', { projects: failed.join(', ') }), 0)
      return false
    }
  }
  if (total) new Notice(tn('replace.done', total))
  return true
}
