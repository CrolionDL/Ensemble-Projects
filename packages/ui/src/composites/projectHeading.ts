import { t, tn } from '@dotpm/core'

/** A project as the heading over its tasks. */
export interface ProjectGroup {
  id: string
  title: string
  color: string
  /** The project it sits under, when that one is shown too. */
  parentId: string | null
  /** Whole percent. Null when nothing in the project counts. */
  progress: number | null
}

/** A heading in place. The count takes in the projects under it. */
export interface ProjectHeading<G extends ProjectGroup = ProjectGroup> {
  group: G
  depth: number
  collapsed: boolean
  count: number
}

/**
 * Visits the projects as their headings stand, a sub-project's under its parent's. One
 * without tasks gets none, and nothing inside a collapsed one is visited.
 */
export function walkGroups<G extends ProjectGroup, T>(
  groups: G[],
  collapsedIds: ReadonlySet<string>,
  tasksOf: (group: G) => T[],
  visit: (heading: ProjectHeading<G>, tasksUnder: T[]) => void
): void {
  const shown = new Set(groups.map((group) => group.id))
  const childrenOf = (id: string | null): G[] =>
    groups.filter((group) => (group.parentId !== null && shown.has(group.parentId) ? group.parentId : null) === id)
  const under = (group: G): T[] => [...tasksOf(group), ...childrenOf(group.id).flatMap(under)]
  const add = (group: G, depth: number): void => {
    const tasks = under(group)
    if (!tasks.length) return
    const collapsed = collapsedIds.has(group.id)
    visit({ group, depth, collapsed, count: tasks.length }, tasks)
    if (!collapsed) for (const child of childrenOf(group.id)) add(child, depth + 1)
  }
  for (const group of childrenOf(null)) add(group, 0)
}

/** The project's color, name and task count. The name is a link when it can be opened. */
export function renderHeadingName(
  container: HTMLElement,
  { group, count }: ProjectHeading,
  onOpen?: (event: MouseEvent) => unknown
): HTMLElement {
  container.createSpan('pm-project-heading-swatch').setCssStyles({ backgroundColor: group.color })
  const nameEl = container.createDiv('pm-project-heading-name')
  const titleEl = nameEl.createSpan({ text: group.title, cls: 'pm-project-heading-title' })
  if (onOpen) {
    titleEl.addClass('pm-project-heading-title--link')
    titleEl.setAttr('aria-label', t('projectChip.open', { title: group.title }))
    titleEl.addEventListener('click', (e) => {
      e.stopPropagation()
      onOpen(e)
    })
  }
  nameEl.createSpan({ text: tn('header.taskCount', count), cls: 'pm-project-heading-count' })
  return nameEl
}
