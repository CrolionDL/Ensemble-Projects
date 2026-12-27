import { Keymap, type PaneType, TFile, type ViewState, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { ScopeSpec } from '#store'
import type { ProjectPage, ViewMode } from '@dotpm/core'
import { PM_DASHBOARD_VIEW_TYPE } from './DashboardView'
import { PM_PROJECT_EDIT_VIEW_TYPE } from './ProjectEditView'
import { PM_PROJECT_OVERVIEW_VIEW_TYPE } from './ProjectOverviewView'
import { PM_PROJECT_VIEW_TYPE } from './ProjectView'
import { PM_RELEASE_NOTES_VIEW_TYPE } from './ReleaseNotesView'
import { PM_TASK_VIEW_TYPE, type TaskViewState } from './TaskView'
import { PM_UPDATE_VIEW_TYPE } from './WeeklyUpdateView'

/** A tab to navigate within, or the kind of new one to open. Left out, the plugin's own tab is used. */
export type OpenTarget = WorkspaceLeaf | PaneType

/** Where a click lands: in place, or in a new tab with the modifier held, as on any Obsidian link. */
export function clickTarget(event: MouseEvent, leaf?: WorkspaceLeaf): OpenTarget | undefined {
  const pane = Keymap.isModEvent(event)
  if (!pane) return leaf
  return pane === true ? 'tab' : pane
}

export class PMViewRouter {
  constructor(private plugin: PMPlugin) {}

  /** The tab the plugin's pages are in, the one in use first. A pinned tab stays as it is. */
  private pageLeaf(): WorkspaceLeaf {
    const ws = this.plugin.app.workspace
    // Listed here, not at the top: the views import this module back, so their names aren't set yet there.
    const types = [
      PM_DASHBOARD_VIEW_TYPE,
      PM_PROJECT_OVERVIEW_VIEW_TYPE,
      PM_PROJECT_VIEW_TYPE,
      PM_PROJECT_EDIT_VIEW_TYPE,
      PM_UPDATE_VIEW_TYPE
    ]
    const pages = types.flatMap((type) => ws.getLeavesOfType(type)).filter((leaf) => !leaf.getViewState().pinned)
    const recent = ws.getMostRecentLeaf()
    return pages.find((leaf) => leaf === recent) ?? pages[0] ?? ws.getLeaf('tab')
  }

  private async open(type: string, state: Record<string, unknown>, target?: OpenTarget): Promise<void> {
    const ws = this.plugin.app.workspace
    const leaf = typeof target === 'string' ? ws.getLeaf(target) : (target ?? this.pageLeaf())
    await leaf.setViewState({ type, state })
    if (leaf !== target) await ws.revealLeaf(leaf)
  }

  async openDashboard(target?: OpenTarget): Promise<void> {
    await this.open(PM_DASHBOARD_VIEW_TYPE, {}, target)
  }

  async openWeeklyUpdate(target?: OpenTarget): Promise<void> {
    await this.open(PM_UPDATE_VIEW_TYPE, {}, target)
  }

  async openProject(file: TFile): Promise<void> {
    await this.openScope(this.tasksScope(file.path))
  }

  /** Without a mode, an open view keeps its own and a new one starts in the default. */
  async openScope(scope: ScopeSpec, target?: OpenTarget, mode?: ViewMode): Promise<void> {
    await this.open(PM_PROJECT_VIEW_TYPE, { scope, ...(mode && { mode }) }, target)
  }

  /** One of a project's pages, or of the page of all projects when `path` is null. */
  async openPage(path: string | null, page: ProjectPage, target?: OpenTarget): Promise<void> {
    if (page === 'overview') await (path === null ? this.openDashboard(target) : this.openProjectOverview(path, target))
    else await this.openScope(path === null ? { kind: 'vault' } : this.tasksScope(path), target, page)
  }

  /** A project's tasks, with those of its sub-projects when it has any and they weren't left out. */
  tasksScope(path: string): ScopeSpec {
    const { index, settings } = this.plugin
    const alone = settings.projectSets[path]?.alone || !index.childRefs(path, index.isArchived(path)).length
    return { kind: alone ? 'project' : 'subtree', path }
  }

  async openProjectOverview(path: string, target?: OpenTarget): Promise<void> {
    await this.open(PM_PROJECT_OVERVIEW_VIEW_TYPE, { filePath: path }, target)
  }

  /** The page a project opens on: its own choice, else the one in the settings. */
  defaultPage(path: string): ProjectPage {
    const { index, settings } = this.plugin
    const own = index.projectRef(path)?.config?.defaultView
    return own ?? (settings.projectSurface === 'tasks' ? settings.defaultView : 'overview')
  }

  projectLinkViewState(path: string): ViewState {
    const mode = this.defaultPage(path)
    if (mode === 'overview') return { type: PM_PROJECT_OVERVIEW_VIEW_TYPE, state: { filePath: path } }
    return { type: PM_PROJECT_VIEW_TYPE, state: { scope: this.tasksScope(path), mode } }
  }

  async openProjectLink(path: string, target?: OpenTarget): Promise<void> {
    const { type, state } = this.projectLinkViewState(path)
    await this.open(type, state ?? {}, target)
  }

  async openProjectEdit(path: string, target?: OpenTarget): Promise<void> {
    await this.open(PM_PROJECT_EDIT_VIEW_TYPE, { filePath: path }, target)
  }

  async openTask(state: TaskViewState, target: OpenTarget = 'tab'): Promise<void> {
    await this.open(PM_TASK_VIEW_TYPE, state, target)
  }

  /** Pass the version an update came from to show every release since it. */
  async openReleaseNotes(since?: string): Promise<void> {
    await this.open(PM_RELEASE_NOTES_VIEW_TYPE, since ? { since } : {}, 'tab')
  }

  async openProjectByPath(path: string): Promise<void> {
    const file = this.plugin.app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile) await this.openProject(file)
  }
}
