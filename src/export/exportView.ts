import { Notice, Platform, normalizePath } from 'obsidian'
import { applyTaskFilterFlat, flattenTasks, milestoneMode, sanitizeFileName, t } from '@dotpm/core'
import type PMPlugin from '#main'
import { type ProjectScope, findIgnoringCase, folderOf, personKeyer } from '#store'
import { confirmDialog } from '#ui/ModalFactory'
import type { ProjectView } from '../views/ProjectView'
import { renderSnapshotHtml } from './html'
import { type ExportViewState, buildSnapshot } from './snapshot'

export interface ExportCounts {
  projects: number
  tasks: number
  archived: number
  /** In the file though the view leaves them out. */
  hidden: number
}

export function exportCounts(
  plugin: PMPlugin,
  scope: ProjectScope,
  { mode, filter, milestones }: ExportViewState
): ExportCounts {
  const all = scope.projects.flatMap((project) => flattenTasks(project.tasks))
  const open = all.filter(({ task }) => !task.archived)
  const hideMilestones = milestoneMode(mode, milestones) === 'hidden'
  const shown = applyTaskFilterFlat(
    open,
    { filter, text: '', hideMilestones },
    scope.filterContext(personKeyer(plugin.app))
  )
  return {
    projects: scope.projects.length,
    tasks: all.length,
    archived: all.length - open.length,
    hidden: open.length - shown.length
  }
}

function freePath(plugin: PMPlugin, base: string): string {
  let path = normalizePath(`${base}.html`)
  for (let n = 2; findIgnoringCase(plugin.app, path); n++) path = normalizePath(`${base} ${n}.html`)
  return path
}

/**
 * Writes the view as one HTML file beside the project note, never over an earlier one, and opens
 * it on desktop. The file holds every task whatever the filter, so what goes in is said first.
 * Null when that was declined.
 */
export async function exportViewAsHtml(plugin: PMPlugin, view: ProjectView): Promise<string | null> {
  const scope = view.projectScope
  const primary = scope?.primary
  if (!scope || !primary) throw new Error('nothing to export: the view holds no project')
  const folder = folderOf(primary.filePath)
  const base = `${folder ? folder + '/' : ''}${sanitizeFileName(scope.label())} snapshot`
  const state = view.exportState()
  const counts = exportCounts(plugin, scope, state)
  const lines = [
    t('export.confirm'),
    t('export.counts', { ...counts }),
    ...(counts.hidden ? [t('export.hidden', { count: counts.hidden })] : []),
    ...(view.exportsAsTable() ? [t('export.asTable')] : []),
    t('export.target', { path: freePath(plugin, base) }),
    t('export.reportInstead')
  ]
  if (!(await confirmDialog(plugin.app, lines.join('\n'), t('export.action'), false))) return null
  const html = renderSnapshotHtml(await buildSnapshot(plugin, scope, state))
  const path = freePath(plugin, base)
  await plugin.app.vault.create(path, html)
  new Notice(t('export.saved', { path }))
  if (Platform.isDesktopApp) {
    const app = plugin.app as typeof plugin.app & { openWithDefaultApp?: (path: string) => Promise<void> }
    await app.openWithDefaultApp?.(path)
  }
  return path
}
