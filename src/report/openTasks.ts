import { type App, TFile } from 'obsidian'
import { FRONTMATTER_KEY, TASK_FRONTMATTER_KEY, parseFrontmatter } from '@dotpm/core'
import type { ProjectRef, TaskRef } from '#store'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A note's properties from disk now, or null when it is gone or can't be read. */
async function propertiesOf(app: App, path: string): Promise<Record<string, unknown> | null> {
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  try {
    const parsed = parseFrontmatter(await app.vault.read(file))
    return parsed.kind === 'frontmatter' ? parsed.frontmatter : null
  } catch {
    return null
  }
}

/**
 * Of these tasks, those whose note, read from disk now, still says they may be shown to
 * others, each with the title it has there. A note that can't be read allows nothing.
 */
export async function openOnDisk(app: App, tasks: TaskRef[]): Promise<Map<string, string>> {
  const open = await Promise.all(
    tasks.map(async ({ id, path, title }): Promise<[string, string][]> => {
      const now = await propertiesOf(app, path)
      if (now?.[TASK_FRONTMATTER_KEY] !== true || now.id !== id || now.external !== true) return []
      return [[id, text(now.title) || title]]
    })
  )
  return new Map(open.flat())
}

/** What these projects are called on disk now, by id. One whose note can't be read, or became another's, is left out. */
export async function projectNamesOnDisk(app: App, projects: ProjectRef[]): Promise<Map<string, string>> {
  const names = await Promise.all(
    projects.map(async ({ id, path, title }): Promise<[string, string][]> => {
      const now = await propertiesOf(app, path)
      if (now?.[FRONTMATTER_KEY] !== true || (now.id !== undefined && now.id !== id)) return []
      return [[id, text(now.title) || title]]
    })
  )
  return new Map(names.flat())
}
