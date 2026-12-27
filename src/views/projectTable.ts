import type PMPlugin from '#main'
import { openBaseline } from '#modals/BaselineModal'
import type { ProjectRef } from '#store'
import {
  type ProjectGroupBy,
  type ProjectListField,
  dateUrgency,
  deviationText,
  formatDateShort,
  percentText,
  t,
  today
} from '@dotpm/core'
import { CollapseToggle, ProjectRow, projectFieldLabel, renderPlanState, renderSpanBar, safeAsync } from '@dotpm/ui'
import { attachColumnResize } from './columnResize'
import { linkedRefs } from './linkedRefs'
import { renderCard, renderFoldAll } from './panels'
import { byDateText, type Axis, axisOver, comparable, renderPlanDetail, spanText } from './planPanels'
import { openProjectContextMenu } from './ProjectListRenderer'

const TITLE_MIN_WIDTH = 120

export interface ProjectTableRow {
  ref: ProjectRef
  depth: number
  guides: boolean[]
  isLastChild: boolean
  /** Sub-projects that have rows of their own here, or would were this one not collapsed. */
  childCount: number
  collapsed: boolean
  collapsible: boolean
}

export interface ProjectTableOpts {
  plugin: PMPlugin
  title: string
  /** Says in the heading how many tasks go by their dates, where nothing above the table does. */
  noteByDate?: boolean
  /** The columns after the project, in order. */
  fields: ProjectListField[]
  groups: {
    heading?: { label: string; count: number; collapsed: boolean; onToggle: () => void }
    rows: ProjectTableRow[]
  }[]
  /** The projects whose details are open. */
  opened: ReadonlySet<string>
  onOpen: (path: string, open: boolean) => void
  /** The rows are only some of them: what they are, and the way back to all. */
  narrowed?: { label: string; onClear: () => void }
  /** Folds or unfolds every row. Leave it out where there is only one. */
  onFoldAll?: (fold: boolean) => void
  /** A column was dragged shut. Leave it out where the columns are fixed. */
  onHide?: (field: ProjectListField) => void
  openProject: (path: string, event: MouseEvent) => Promise<void>
  redraw: () => void
}

/** Projects side by side, without the tree. */
export const flatRows = (refs: ProjectRef[]): ProjectTableRow[] =>
  refs.map((ref, i) => ({
    ref,
    depth: 0,
    guides: [],
    isLastChild: i === refs.length - 1,
    childCount: 0,
    collapsed: false,
    collapsible: false
  }))

export function projectGroupLabel(groupBy: ProjectGroupBy, key: string): string {
  if (groupBy === 'tag') return key ? `#${key}` : t('list.noTag')
  return key ? `${key}/` : t('list.noFolder')
}

/**
 * Projects under one another on one time axis: tasks, days, how much is done and how that
 * compares with the plan. Picking a row opens its people, finish date and deliverables under it.
 */
export function renderProjectTable(parent: HTMLElement, opts: ProjectTableOpts): void {
  const { plugin, fields } = opts
  const { index } = plugin
  const shown = opts.groups.flatMap((group) => (group.heading?.collapsed ? [] : group.rows))
  if (!shown.length && !opts.groups.some((group) => group.heading)) return
  const spans = new Map(shown.map(({ ref }) => [ref.path, index.spanOf(ref)]))
  const axis = axisOver([...spans.values()])
  const late = [...spans.values()].some((span) => span && span.forecast > span.finish)
  // Each project once: a row's count takes in its sub-projects, which may have rows of their own.
  const refs = [...new Map(shown.map(({ ref }) => [ref.path, ref])).values()]
  const paths = new Set(refs.map((ref) => ref.path))
  const tops = refs.filter((ref) => !index.ancestorRefs(ref.path).some((parent) => paths.has(parent.path)))
  const note = [
    opts.noteByDate && byDateText(tops.reduce((sum, ref) => sum + index.byDateCount(ref), 0)),
    late && fields.includes('timeline') ? t('plan.legendLate') : ''
  ]
    .filter(Boolean)
    .join(' · ')

  const card = renderCard(parent, opts.title, note, 'pm-card--flush pm-plan-card')
  if (opts.onFoldAll) {
    const anyOpen =
      opts.groups.some(({ heading }) => heading && !heading.collapsed) ||
      shown.some((row) => (row.childCount > 0 && row.collapsible && !row.collapsed) || opts.opened.has(row.ref.path))
    renderFoldAll(card, anyOpen, opts.onFoldAll)
  }
  if (opts.narrowed) {
    const head = card.querySelector<HTMLElement>('.pm-card-head') ?? card
    head.createSpan({ cls: 'pm-card-note pm-narrowed', text: opts.narrowed.label })
    const clear = head.createEl('button', { cls: 'pm-plan-link pm-narrowed-clear', text: t('plan.showAllProjects') })
    clear.addEventListener('click', opts.narrowed.onClear)
  }
  const wrapper = card.createDiv('pm-table-wrapper')
  wrapper.setAttr('data-borders', plugin.settings.lineBorders)
  const table = wrapper.createEl('table', { cls: 'pm-table pm-project-table' })
  renderHead(table, opts, axis)
  const tbody = table.createEl('tbody')
  const colspan = String(fields.length + 1)
  for (const { heading, rows } of opts.groups) {
    if (heading) {
      const row = tbody.createEl('tr', { cls: 'pm-project-group-row' })
      const inner = row.createEl('td', { attr: { colspan } }).createDiv('pm-project-group')
      new CollapseToggle(inner, {
        collapsed: heading.collapsed,
        subject: heading.label,
        onToggle: heading.onToggle
      })
      inner.createSpan({ cls: 'pm-project-group-label', text: heading.label })
      inner.createSpan({ cls: 'pm-project-group-count', text: String(heading.count) })
      if (heading.collapsed) continue
    }
    for (const row of rows) renderRow(tbody, opts, row, axis, colspan)
  }
}

function renderHead(table: HTMLElement, opts: ProjectTableOpts, axis: Axis | null): void {
  const { settings } = opts.plugin
  const widths = settings.projectColumnWidths
  const head = table.createEl('thead').createEl('tr')
  // Whatever the other columns leave goes to the bars, or to the names where there are none.
  const fill = opts.fields.includes('timeline') ? 'timeline' : 'project'
  for (const id of ['project', ...opts.fields] as const) {
    const th = head.createEl('th', { cls: `pm-project-th--${id}` })
    if (id === 'timeline' && axis) renderAxis(th, axis)
    else th.setText(id === 'project' ? t('columns.project') : projectFieldLabel(id))
    const width = widths[id]
    if (width) th.setCssStyles({ minWidth: `${width}px`, ...(id !== fill && { width: `${width}px` }) })
    else if (id === fill) th.addClass('pm-project-th-fill')
    const min = id === 'project' ? TITLE_MIN_WIDTH : opts.onHide ? null : 40
    const save = (next: number | undefined): void => {
      const { [id]: _, ...rest } = settings.projectColumnWidths
      settings.projectColumnWidths = next === undefined ? rest : { ...rest, [id]: next }
      void opts.plugin.saveSettings()
      opts.redraw()
    }
    const handle = attachColumnResize(th, min, (next) => {
      if (next === null && id !== 'project') opts.onHide?.(id)
      else save(next ?? undefined)
    })
    handle.addEventListener('dblclick', (event) => {
      event.stopPropagation()
      save(undefined)
    })
  }
}

/** The first day, today and the last, over the bars they stand for. */
function renderAxis(th: HTMLElement, axis: Axis): void {
  th.setAttr('aria-label', t('columns.timeline'))
  const line = th.createDiv('pm-plan-axis')
  const now = axis.pos(today().toString())
  if (now > 24) line.createSpan({ text: formatDateShort(axis.start) })
  if (now < 76) line.createSpan({ cls: 'pm-plan-axis-end', text: formatDateShort(axis.end) })
  const label = line.createSpan({ cls: 'pm-plan-axis-today', text: t('dates.today') })
  label.style.left = `${now}%`
  if (now <= 8) label.addClass('pm-plan-axis-today--start')
  if (now >= 92) label.addClass('pm-plan-axis-today--end')
}

function renderRow(
  tbody: HTMLElement,
  opts: ProjectTableOpts,
  row: ProjectTableRow,
  axis: Axis | null,
  colspan: string
): void {
  const { plugin } = opts
  const { index } = plugin
  const { ref } = row
  const plan = index.planOf(ref)
  const span = index.spanOf(ref)
  const { done, total, overdue, latestDue } = index.rollupSummary(ref)
  const { expected, deviation } = comparable(plan)
  const open = opts.opened.has(ref.path)

  const renderPlan = (cell: HTMLElement, field: ProjectListField): void => {
    if (field === 'timeline') {
      if (axis && span) {
        renderSpanBar(cell, {
          color: ref.color,
          start: axis.pos(span.start),
          finish: axis.pos(span.finish),
          forecast: axis.pos(span.forecast),
          today: axis.pos(today().toString()),
          actual: plan.actual ?? 0,
          tooltip: spanText(span, plan.baseline !== null)
        })
      } else cell.createSpan({ cls: 'pm-overview-muted', text: t('overview.noDates') })
    } else if (field === 'actual') cell.setText(plan.actual === null ? '' : percentText(plan.actual))
    else if (field === 'expected') cell.setText(expected === null ? '' : percentText(expected))
    else if (field === 'state') renderPlanState(cell, plan.state)
    else if (field === 'deviation') {
      if (deviation !== null) cell.setText(deviationText(deviation, index.thresholdsOf(ref)))
      else if (plan.state === 'no-baseline') {
        const set = cell.createEl('button', { cls: 'pm-plan-link', text: t('plan.setBaseline') })
        set.addEventListener('click', () => openBaseline(plugin, ref.path))
      }
    }
  }

  new ProjectRow(tbody, {
    title: ref.title,
    icon: ref.icon,
    color: ref.color,
    depth: row.depth,
    treeGuides: plugin.settings.showSubtreeConnections ? row.guides : null,
    isLastChild: row.isLastChild,
    childCount: row.childCount,
    fields: opts.fields,
    collapsed: row.collapsed,
    archived: index.isArchived(ref.path),
    tasksDone: done,
    tasksTotal: total,
    overdue,
    members: linkedRefs(plugin.app, ref.teamMembers, ref.path),
    dueLabel: formatDateShort(ref.due || latestDue),
    dueUrgency: dateUrgency(ref.due || latestDue, overdue > 0),
    renderPlan,
    open,
    onToggleCollapsed: row.collapsible
      ? safeAsync(async () => {
          await plugin.toggleProjectCollapsed(ref.path)
          opts.redraw()
        })
      : undefined,
    onTitle: safeAsync((event: MouseEvent) => opts.openProject(ref.path, event)),
    onClick: () => opts.onOpen(ref.path, !open),
    onContextMenu: (event) =>
      openProjectContextMenu(plugin, ref, event, opts.redraw, {
        open,
        toggle: () => opts.onOpen(ref.path, !open)
      })
  })
  if (!open) return
  const cell = tbody.createEl('tr', { cls: 'pm-plan-detail-row' }).createEl('td', { attr: { colspan } })
  const box = cell.createDiv('pm-plan-detail-box')
  const listChildren = row.childCount === 0 || row.collapsed
  renderPlanDetail(box, { plugin, openProject: opts.openProject, listChildren }, ref, plan, span)
}
