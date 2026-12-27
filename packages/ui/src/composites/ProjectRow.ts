import { type ProjectListField, t, tn } from '@dotpm/core'
import { AvatarStack, type AvatarPerson } from '#primitives/AvatarStack'
import { Chip } from '#primitives/Chip'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { renderDueChip, renderOverdueChip, type DueUrgency } from './dueChip'
import { renderGlyph } from './properties'
import { renderTreeGuides } from './treeGuides'

export interface ProjectRowProps {
  title: string
  icon: string
  color: string
  depth: number
  /** One entry per indent column: does an ancestor at that column still have rows below it. Null draws no connectors. */
  treeGuides: boolean[] | null
  isLastChild: boolean
  /** Sub-projects below this one. Above zero, the counts are the caller's subtree rollup. */
  childCount: number
  /** The cells after the title, in order. */
  fields: ProjectListField[]
  collapsed: boolean
  archived: boolean
  tasksDone: number
  tasksTotal: number
  overdue: number
  members: AvatarPerson[]
  /** Fills the cells that say how the project stands against its plan. */
  renderPlan?: (cell: HTMLElement, field: ProjectListField) => void
  /** Whether the project's details are open under the row; leave it out where it has none to open. */
  open?: boolean
  /** Formatted by the caller; empty when nothing in the project has a date. */
  dueLabel: string
  dueUrgency: DueUrgency
  /** Leave it out while the list can't collapse, such as during a search: the row then has no toggle. */
  onToggleCollapsed?: () => void
  onTitle: (event: MouseEvent) => void
  onClick: (event: MouseEvent) => void
  onContextMenu: (e: MouseEvent) => void
}

const ROW_IGNORE_SELECTOR = 'button, .pm-chip--interactive, .pm-icon-btn, .pm-collapse-toggle'

export class ProjectRow {
  el: HTMLTableRowElement

  constructor(tbody: HTMLElement, props: ProjectRowProps) {
    this.el = tbody.createEl('tr', { cls: 'pm-table-row pm-project-row' })
    if (props.archived) this.el.addClass('pm-table-row--archived')
    this.el.style.setProperty('--depth', String(props.depth))

    const title = this.el.createEl('td', { cls: 'pm-table-cell-title pm-table-cell-title--fold' })
    title.toggleClass('pm-table-cell-title--leaf', !props.childCount && props.open === undefined)
    this.el.toggleClass('is-open', !!props.open)
    renderTreeGuides(title, props.treeGuides, props.isLastChild)
    const inner = title.createDiv('pm-table-title-inner')
    const fold = inner.createSpan('pm-table-fold')
    const { onToggleCollapsed } = props
    if (props.childCount > 0 && onToggleCollapsed) {
      new CollapseToggle(fold, {
        collapsed: props.collapsed,
        onToggle: onToggleCollapsed,
        subject: t('collapse.subProjects')
      })
    } else if (props.open !== undefined) {
      // One toggle a row. Where sub-projects have it, a click on the row still opens the details.
      const details = new CollapseToggle(fold, { collapsed: !props.open, onToggle: props.onClick })
      details.el.setAttr('aria-label', t(props.open ? 'plan.hideDetails' : 'plan.showDetails'))
    }
    renderGlyph(inner.createSpan({ cls: 'pm-project-row-icon' }), { icon: props.icon, color: props.color })
    const name = inner.createEl('button', { text: props.title, cls: 'pm-plan-title pm-project-row-title' })
    name.addEventListener('click', (e) => props.onTitle(e))
    if (props.archived) new Chip(inner).setLabel(t('common.archived')).setVariant('outline').setSize('sm')

    for (const field of props.fields) renderCell(this.el.createEl('td', { cls: 'pm-table-cell' }), field, props)

    this.el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement
      if (target.closest(ROW_IGNORE_SELECTOR)) return
      props.onClick(e)
    })
    this.el.addEventListener('contextmenu', (e) => props.onContextMenu(e))
  }
}

function renderCell(cell: HTMLElement, field: ProjectListField, props: ProjectRowProps): void {
  switch (field) {
    case 'tasks':
      cell.addClass('pm-project-cell-tasks')
      cell.createSpan({ cls: 'pm-project-row-tasks', text: `${props.tasksDone}/${props.tasksTotal}` })
      if (props.overdue > 0) renderOverdueChip(cell, tn('projectRow.overdue', props.overdue))
      return
    case 'members':
      cell.addClass('pm-table-cell-assignees')
      new AvatarStack(cell).setPeople(props.members).setMax(3).setSize('sm')
      return
    case 'due':
      if (props.dueLabel) renderDueChip(cell, props.dueLabel, props.dueUrgency, 'sm')
      else cell.createSpan({ cls: 'pm-project-row-empty', text: '—' })
      return
    default:
      cell.addClass(`pm-plan-cell--${field}`)
      props.renderPlan?.(cell, field)
  }
}
