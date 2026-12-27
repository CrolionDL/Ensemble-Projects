import { type App, TFile } from 'obsidian'
import { TASK_FRONTMATTER_KEY, parseFrontmatter } from '@dotpm/core'
import type { TaskRef } from '#store'

/**
 * Of these tasks, the ids of those whose note, read from disk now, still says they may be
 * shown to others. A note that can't be read says nothing, so it allows nothing.
 */
export async function openOnDisk(app: App, tasks: TaskRef[]): Promise<Set<string>> {
  const open = await Promise.all(
    tasks.map(async ({ id, path }) => {
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) return []
      const parsed = parseFrontmatter(await app.vault.read(file))
      if (parsed.kind !== 'frontmatter' || parsed.frontmatter[TASK_FRONTMATTER_KEY] !== true) return []
      return parsed.frontmatter.id === id && parsed.frontmatter.external === true ? [id] : []
    })
  )
  return new Set(open.flat())
}
