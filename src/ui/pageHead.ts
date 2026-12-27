import type { WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { type ProjectPage, type ViewMode, PROJECT_PAGES, t } from '@dotpm/core'
import { IconButton, type ViewHeader, renderViewTabs, safeAsync } from '@dotpm/ui'
import { openReport } from '#modals/ReportModal'

export const PAGE_ICONS: Record<ProjectPage, string> = {
  overview: 'gauge',
  table: 'table',
  gantt: 'chart-gantt',
  kanban: 'kanban',
  calendar: 'calendar-days',
  matrix: 'layout-grid'
}

interface PageTabsProps {
  /** The project the page is about, or null for all of them. */
  path: string | null
  active: ProjectPage
  leaf: WorkspaceLeaf
  /** How the page changes its own mode in place. Left out, every tab opens its page. */
  onMode?: (mode: ViewMode) => void
}

/** The tabs for looking at a project another way, the same on every one of its pages. */
export function renderPageTabs(header: ViewHeader, plugin: PMPlugin, props: PageTabsProps): void {
  const { path, active, leaf, onMode } = props
  renderViewTabs(header.tabs, {
    label: t('header.views'),
    tabs: PROJECT_PAGES.map((id) => ({ id, icon: PAGE_ICONS[id], label: t(`views.${id}`) })),
    active,
    onOpen: safeAsync(async (page: ProjectPage, newTab: boolean) => {
      if (onMode && page !== 'overview' && !newTab) onMode(page)
      else await plugin.router.openPage(path, page, newTab ? 'tab' : leaf)
    })
  })
}

/** What can be done with a project as a whole, as icons at the end of the page's top row. */
export function renderProjectActions(header: ViewHeader, plugin: PMPlugin, path: string, leaf: WorkspaceLeaf): void {
  const add = (icon: string, label: string, run: () => unknown): void => {
    const button = new IconButton(header.actions).setIcon(icon).setTooltip(label)
    button.el.setAttribute('aria-label', label)
    button.onClick(run)
  }
  add(
    'pencil',
    t('project.edit'),
    safeAsync(() => plugin.router.openProjectEdit(path, leaf))
  )
  add('file-output', t('report.export'), () => openReport(plugin, path))
  add(
    'file-text',
    t('project.openAsNote'),
    safeAsync(() => plugin.openAsMarkdown(path, leaf))
  )
  const archived = plugin.index.isArchived(path)
  add(
    archived ? 'archive-restore' : 'archive',
    t(archived ? 'common.unarchive' : 'common.archive'),
    safeAsync(() => plugin.setProjectArchived(path, !archived))
  )
}
