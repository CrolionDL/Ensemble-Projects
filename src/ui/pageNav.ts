import { type ItemView, Platform, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { ProjectRef } from '#store'
import { PluginMenu } from './PluginMenu'
import { findParentId, findTaskById, t, type Project, type ProjectPage as PageId } from '@dotpm/core'
import { type CrumbAncestor, IconButton, ViewHeader, renderBreadcrumb, safeAsync, showMenuBelow } from '@dotpm/ui'

/** Where a crumb opens: the page's own tab, or a new one with the modifier held. */
const target = (leaf: WorkspaceLeaf | undefined, newTab: boolean): WorkspaceLeaf | 'tab' | undefined =>
  newTab ? 'tab' : leaf

export type ProjectPage = 'overview' | 'tasks'

/** The levels above a project, the home page first. The projects among them open on the same page as this one. */
export function crumbsAbove(
  plugin: PMPlugin,
  projectPath: string,
  page: ProjectPage,
  leaf?: WorkspaceLeaf
): CrumbAncestor[] {
  return [
    homeCrumb(plugin, leaf),
    ...plugin.index.ancestorRefs(projectPath).map((ref) => crumb(ref, plugin, page, leaf))
  ]
}

/** The projects beside this one under the same parent, itself among them. None where it has no parent. */
export function projectSiblings({ index }: PMPlugin, path: string): ProjectRef[] {
  const parent = index.ancestorRefs(path).at(-1)
  return parent ? index.childRefs(parent.path, index.isArchived(path)) : []
}

/** Lists a project's siblings under its name, to go to the same page of another one. */
export function siblingPicker(
  plugin: PMPlugin,
  path: string,
  page: PageId,
  leaf?: WorkspaceLeaf
): ((anchor: HTMLElement) => void) | undefined {
  const siblings = projectSiblings(plugin, path)
  if (siblings.length < 2) return undefined
  return (anchor) => {
    const menu = new PluginMenu()
    for (const ref of siblings) {
      menu.addItem((item) =>
        item
          .setTitle(ref.title)
          .setChecked(ref.path === path)
          .onClick(
            safeAsync(async (e: MouseEvent | KeyboardEvent) => {
              const newTab = e.ctrlKey || e.metaKey
              if (ref.path !== path || newTab) await plugin.router.openPage(ref.path, page, target(leaf, newTab))
            })
          )
      )
    }
    showMenuBelow(menu, anchor)
  }
}

export function homeCrumb(plugin: PMPlugin, leaf?: WorkspaceLeaf): CrumbAncestor {
  return {
    title: t('dashboard.title'),
    icon: 'library',
    onOpen: safeAsync((newTab: boolean) => plugin.router.openDashboard(target(leaf, newTab)))
  }
}

export function crumb(
  { title, path, icon, color }: { title: string; path: string; icon?: string; color?: string },
  { router }: PMPlugin,
  page: ProjectPage,
  leaf?: WorkspaceLeaf
): CrumbAncestor {
  return {
    title,
    icon,
    color,
    onOpen: safeAsync((newTab: boolean) =>
      page === 'overview'
        ? router.openProjectOverview(path, target(leaf, newTab))
        : router.openScope(router.tasksScope(path), target(leaf, newTab))
    )
  }
}

/** The levels above a task: home, its projects, then the tasks it sits under. */
export function taskCrumbs(
  plugin: PMPlugin,
  project: Project,
  parentId: string | null,
  openTask: (path: string, newTab: boolean) => void,
  leaf?: WorkspaceLeaf
): CrumbAncestor[] {
  const parents: CrumbAncestor[] = []
  const seen = new Set<string>()
  for (let id = parentId; id && !seen.has(id);) {
    seen.add(id)
    const task = findTaskById(project, id)
    if (!task) break
    const { filePath } = task
    if (filePath) parents.unshift({ title: task.title, onOpen: (newTab) => openTask(filePath, newTab) })
    id = findParentId(project, id)
  }
  const { title, icon, color, filePath: path } = project
  return [
    ...crumbsAbove(plugin, project.filePath, 'tasks', leaf),
    crumb({ title, path, icon, color }, plugin, 'tasks', leaf),
    ...parents
  ]
}

/** One step up: the last of the levels above the page. */
export function renderUpButton(parent: HTMLElement, above: CrumbAncestor[]): void {
  const up = above[above.length - 1]
  if (!up) return
  new IconButton(parent)
    .setIcon('corner-left-up')
    .setTooltip(t('header.up', { title: up.title }))
    .onClick((event) => up.onOpen(event.ctrlKey || event.metaKey))
}

/** The top row of a page: where the reader is, and what can be done with it as a whole. */
export function renderPageHeader(
  mount: HTMLElement,
  native: NativeHeader,
  {
    above,
    tabs,
    actions,
    ...page
  }: {
    icon?: string
    color?: string
    title: string
    above: CrumbAncestor[]
    /** Given, the title opens a choice of what to look at instead. */
    onPick?: (anchor: HTMLElement) => void
    /** Fills the slot after the title. */
    tabs?: (header: ViewHeader) => void
    /** Fills the slot before the plugin's own buttons. */
    actions?: (header: ViewHeader) => void
  }
): ViewHeader {
  const header = new ViewHeader(mount)
  native.mount(header.start, header.end)
  renderUpButton(header.start, above)
  renderBreadcrumb(header.context, {
    ...page,
    pickLabel: t('header.switchSibling'),
    ancestors: above,
    foldLabel: t('header.parentProjects')
  })
  tabs?.(header)
  actions?.(header)
  header.fit()
  return header
}

/**
 * The page's own header standing in for the one Obsidian draws over every view. The back and
 * forward buttons, the bookmark and the "More options" menu are moved rather than rebuilt, so
 * they keep working as Obsidian and other plugins set them up. Whenever they can't be found
 * the native header stays, and closing the page puts them back.
 */
export class NativeHeader {
  private readonly native: HTMLElement | null
  private readonly nav: HTMLElement | null
  private readonly actions: HTMLElement | null
  private own: HTMLElement[] = []
  private readonly places: { el: HTMLElement; before: Comment }[] = []

  constructor(
    private view: ItemView,
    private plugin: PMPlugin
  ) {
    const { containerEl } = view
    this.native = Platform.isMobile ? null : containerEl.querySelector<HTMLElement>(':scope > .view-header')
    this.nav = this.native?.querySelector<HTMLElement>('.view-header-nav-buttons') ?? null
    this.actions = this.native?.querySelector<HTMLElement>('.view-actions') ?? null
    view.register(() => this.restore())
  }

  /** Puts the buttons at both ends of a header row. Call again whenever the row is drawn anew. */
  mount(start: HTMLElement, end: HTMLElement): void {
    for (const el of this.own) el.remove()
    this.own = [
      this.plugin.reminders.renderBell(end),
      new IconButton(end)
        .setIcon('settings')
        .setTooltip(t('header.pluginSettings'))
        .onClick(() => this.plugin.openSettings()).el
    ]
    if (!this.nav || !this.actions) return
    if (!this.places.length) {
      for (const el of [this.nav, this.actions]) {
        const before = el.ownerDocument.createComment('pm')
        el.before(before)
        this.places.push({ el, before })
      }
    }
    start.prepend(this.nav)
    end.append(this.actions)
    this.view.containerEl.addClass('pm-view--own-header')
  }

  private restore(): void {
    for (const { el, before } of this.places) before.replaceWith(el)
    this.places.length = 0
    this.view.containerEl.removeClass('pm-view--own-header')
  }
}
