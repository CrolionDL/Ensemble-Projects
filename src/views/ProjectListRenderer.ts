import type PMPlugin from '#main'
import { openBaseline } from '#modals/BaselineModal'
import { openReport } from '#modals/ReportModal'
import { folderOf, projectFolderOf, type ProjectRef } from '#store'
import { type ProjectListItem, t } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { PluginMenu } from '#ui/PluginMenu'

/** Every project the list covers, as trees, with the rolled-up counts a parent row shows. */
export function projectListItems(plugin: PMPlugin): ProjectListItem[] {
  const { index } = plugin
  const showArchived = plugin.settings.showArchivedProjects
  const itemOf = (ref: ProjectRef): ProjectListItem => {
    const children = index.childRefs(ref.path, showArchived)
    const { total, done, overdue, latestDue, progress } = index.rollupSummary(ref)
    return {
      path: ref.path,
      title: ref.title,
      folder: folderOf(projectFolderOf(plugin.app, ref.path) ?? ref.path),
      tags: ref.tags,
      done,
      total,
      overdue,
      latestDue: ref.due || latestDue,
      progress,
      children: children.map(itemOf)
    }
  }
  return index.rootRefs(showArchived).map(itemOf)
}

/** `redraw` is for a list that doesn't draw itself again when the index changes. */
export function openProjectContextMenu(
  plugin: PMPlugin,
  ref: ProjectRef,
  e: MouseEvent,
  redraw?: () => void,
  details?: { open: boolean; toggle: () => void }
): void {
  const menu = new PluginMenu()
  if (details) {
    menu.addItem((item) =>
      item
        .setTitle(t(details.open ? 'plan.hideDetails' : 'plan.showDetails'))
        .setIcon('list-tree')
        .onClick(details.toggle)
    )
    menu.addSeparator()
  }
  menu.addItem((item) =>
    item
      .setTitle(t('project.openInNewTab'))
      .setIcon('file-plus')
      .onClick(safeAsync(() => plugin.router.openProjectLink(ref.path, 'tab')))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('project.openOverview'))
      .setIcon('file-text')
      .onClick(safeAsync(() => plugin.router.openProjectOverview(ref.path)))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('project.openTasks'))
      .setIcon('table')
      .onClick(safeAsync(() => plugin.router.openScope(plugin.router.tasksScope(ref.path))))
  )
  menu.addSeparator()
  menu.addItem((item) =>
    item
      .setTitle(t('report.export'))
      .setIcon('file-output')
      .onClick(() => openReport(plugin, ref.path))
  )
  menu.addItem((item) =>
    item
      .setTitle(t(plugin.index.currentBaseline(ref) ? 'plan.resetBaseline' : 'plan.setBaseline'))
      .setIcon('flag')
      .onClick(() => openBaseline(plugin, ref.path))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('commands.duplicateProject'))
      .setIcon('copy')
      .onClick(
        safeAsync(async () => {
          const project = await plugin.store.loadProjectByPath(ref.path)
          if (!project) return
          await plugin.duplicateProjectFlow(project)
        })
      )
  )
  menu.addItem((item) =>
    item
      .setTitle(t('project.edit'))
      .setIcon('settings')
      .onClick(safeAsync(() => plugin.router.openProjectEdit(ref.path)))
  )
  menu.addSeparator()
  if (!plugin.index.isArchived(ref.path)) {
    menu.addItem((item) =>
      item
        .setTitle(t('project.archive'))
        .setIcon('archive')
        .onClick(safeAsync(() => plugin.setProjectArchived(ref.path, true)))
    )
  } else if (ref.archived) {
    menu.addItem((item) =>
      item
        .setTitle(t('project.unarchive'))
        .setIcon('archive-restore')
        .onClick(safeAsync(() => plugin.setProjectArchived(ref.path, false)))
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('project.delete'))
      .setIcon('trash-2')
      .setWarning(true)
      .onClick(
        safeAsync(async () => {
          const project = await plugin.store.loadProjectByPath(ref.path)
          if (!project) return
          await plugin.store.deleteProject(project)
          redraw?.()
        })
      )
  )
  menu.showAtMouseEvent(e)
}
