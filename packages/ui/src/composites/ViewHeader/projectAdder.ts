import { Checkbox } from '#primitives/Checkbox'
import { ChipButton } from '#primitives/ChipButton'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { Popover } from '#primitives/Popover'
import { t } from '@dotpm/core'
import { renderPopSearch } from '../popoverParts'
import { renderOptionRow } from '../properties/optionList'

export interface AdderProject {
  path: string
  title: string
  icon?: string
  color?: string
  /** The project it sits under, when that one is listed too. */
  parent?: string
  /** Which of the sections it is listed in, by its top-level project. */
  section: string
  taskCount: number
  /** In view whatever is ticked: the page's own project, and its sub-projects while they are shown with it. */
  fixed?: boolean
}

export interface ProjectAdderProps {
  /** Every project that can be added, each parent before its children, the sections in their order. */
  projects: AdderProject[]
  selected: string[]
  /** The project the page is about. */
  current?: string
  /** Whether its sub-projects are in view with it. Left out when it has none. */
  subProjects?: { on: boolean; onChange: (on: boolean) => void }
  /** Other sets of projects to show instead, each closing the panel. */
  presets?: { label: string; active: boolean; onPick: () => void }[]
  /** Runs on every tick, with the paths in the order they are listed. */
  onChange: (paths: string[]) => void
}

/**
 * Which projects are in view beside the page's own. A tick shows at once. A parent's box
 * covers its whole branch and is mixed when only part of it is ticked.
 */
export function renderProjectAdderPanel(parent: HTMLElement, props: ProjectAdderProps, close: () => void): void {
  const byPath = new Map(props.projects.map((project) => [project.path, project]))
  const parentOf = (path: string): string | undefined => {
    const up = byPath.get(path)?.parent
    return up && byPath.has(up) ? up : undefined
  }
  const childrenOf = (path: string): AdderProject[] =>
    props.projects.filter((project) => parentOf(project.path) === path)
  const branch = (path: string): string[] => [path, ...childrenOf(path).flatMap((child) => branch(child.path))]

  const isFixed = (path: string): boolean => !!byPath.get(path)?.fixed
  const selected = new Set(props.selected.filter((path) => byPath.has(path) && !isFixed(path)))
  const expanded = new Set<string>()
  const [first] = props.projects
  for (const project of props.projects) {
    // The first section is the nearest, so it is opened out.
    if (project.section === first.section) expanded.add(project.path)
    if (selected.has(project.path) || project.fixed) {
      for (let up = parentOf(project.path); up; up = parentOf(up)) expanded.add(up)
    }
  }

  const root = parent.createDiv('pm-adder')
  const search = renderPopSearch(root, t('header.findProject'), () => renderList())
  if (props.subProjects) {
    const { on, onChange } = props.subProjects
    const label = root.createEl('label', { cls: 'pm-adder-sub' })
    new Checkbox(label).setChecked(on).onChange((value) => {
      close()
      onChange(value)
    })
    label.createSpan({ text: t('scope.subtree') })
  }
  if (props.presets?.length) {
    const presets = root.createDiv('pm-adder-presets')
    for (const { label, active, onPick } of props.presets) {
      new ChipButton(presets)
        .setVariant('outline')
        .setLabel(label)
        .setActive(active)
        .onClick(() => {
          close()
          onPick()
        })
    }
  }
  const list = root.createDiv('pm-pop-list pm-adder-list')
  const foot = root.createDiv('pm-adder-foot pm-pop-section')
  /** What the buttons act on: every project, or while searching those found. */
  const matching = (): string[] => {
    const query = search.value.trim().toLowerCase()
    return props.projects.flatMap(({ path, title }) =>
      !isFixed(path) && title.toLowerCase().includes(query) ? [path] : []
    )
  }
  const all = new ChipButton(foot)
    .setVariant('flat')
    .setLabel(t('header.tickAll'))
    .onClick(() => {
      for (const path of matching()) selected.add(path)
      changed()
    })
  const invert = new ChipButton(foot)
    .setVariant('flat')
    .setLabel(t('header.tickInvert'))
    .onClick(() => {
      for (const path of matching()) {
        if (!selected.delete(path)) selected.add(path)
      }
      changed()
    })
  // Beside a project of its own, the page can go without any other.
  const clear = props.current
    ? new ChipButton(foot)
        .setVariant('flat')
        .setLabel(t('header.tickClear'))
        .onClick(() => {
          selected.clear()
          changed()
        })
    : null
  clear?.el.addClass('pm-adder-clear')

  const boxes: { path: string; box: Checkbox }[] = []
  const sync = (): void => {
    for (const { path, box } of boxes) {
      const members = branch(path)
      const covered = members.filter((member) => selected.has(member) || isFixed(member)).length
      box.setChecked(covered === members.length).setIndeterminate(covered > 0 && covered < members.length)
    }
    const open = matching()
    all.setDisabled(open.every((path) => selected.has(path)))
    invert.setDisabled(!open.length)
    clear?.setDisabled(!selected.size)
  }
  const changed = (): void => {
    sync()
    props.onChange(props.projects.map((project) => project.path).filter((path) => selected.has(path)))
  }
  const toggle = (path: string): void => {
    const members = branch(path).filter((member) => !isFixed(member))
    if (!members.length) return
    const all = members.every((member) => selected.has(member))
    for (const member of members) {
      if (all) selected.delete(member)
      else selected.add(member)
    }
    changed()
  }

  const renderRow = (project: AdderProject, depth: number, tree: boolean): void => {
    const line = list.createDiv({ cls: 'pm-adder-line', attr: { 'data-path': project.path } })
    line.setCssProps({ '--pm-depth': String(depth) })
    const kids = tree ? childrenOf(project.path) : []
    const isOpen = expanded.has(project.path)
    if (kids.length) {
      new CollapseToggle(line, {
        collapsed: !isOpen,
        subject: t('collapse.subProjects'),
        onToggle: () => setExpanded(project.path, !isOpen)
      })
    } else {
      line.createSpan('pm-adder-gap')
    }
    const box = new Checkbox(line)
      .setAriaLabel(t('header.showProject', { title: project.title }))
      .onChange(() => toggle(project.path))
    // A fixed project can still stand over others that are not.
    box.el.disabled = branch(project.path).every(isFixed)
    boxes.push({ path: project.path, box })
    renderOptionRow(line, {
      label: project.title,
      icon: project.icon,
      color: project.color,
      note: project.fixed
        ? t(project.path === props.current ? 'header.currentProject' : 'header.withCurrent')
        : kids.length && !isOpen
          ? `+${branch(project.path).length - 1}`
          : String(project.taskCount),
      onPick: () => toggle(project.path)
    }).addClass('pm-adder-row')
    if (isOpen) for (const child of kids) renderRow(child, depth + 1, true)
  }

  const renderList = (): void => {
    list.empty()
    boxes.length = 0
    const query = search.value.trim().toLowerCase()
    const shown = props.projects.filter((project) =>
      query ? project.title.toLowerCase().includes(query) : !parentOf(project.path)
    )
    for (const section of new Set(shown.map((project) => project.section))) {
      if (section) list.createDiv({ cls: 'pm-pop-heading', text: section })
      for (const project of shown) if (project.section === section) renderRow(project, 0, !query)
    }
    if (!shown.length) list.createDiv({ cls: 'pm-pop-empty', text: t('header.noProjectMatch') })
    sync()
  }

  const setExpanded = (path: string, open: boolean): void => {
    if (open) expanded.add(path)
    else expanded.delete(path)
    renderList()
    list.find(`[data-path="${CSS.escape(path)}"] button.pm-adder-row`)?.focus()
  }

  root.addEventListener('keydown', (event) => {
    const rows = list.findAll('button.pm-adder-row')
    const at = rows.indexOf(event.target as HTMLElement)
    if (at === -1 && event.target !== search) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = at + (event.key === 'ArrowDown' ? 1 : -1)
      if (next < 0) search.focus()
      else rows[Math.min(next, rows.length - 1)]?.focus()
      return
    }
    const path = rows[at]?.closest<HTMLElement>('.pm-adder-line')?.dataset.path
    if (!path || search.value.trim() || !childrenOf(path).length) return
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const open = event.key === 'ArrowRight'
    if (open !== expanded.has(path)) setExpanded(path, open)
  })

  renderList()
}

export function openProjectAdder(anchor: HTMLElement, props: ProjectAdderProps): Popover {
  const pop = Popover.show({ anchor, width: 320 }, (el, close) => renderProjectAdderPanel(el, props, close))
  pop.contentEl.find('input.pm-pop-field')?.focus()
  return pop
}
