import { ButtonComponent, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { type ProjectPlan, type ProjectRef, type ProjectSpan, type TaskRef, personKeyer } from '#store'
import { openBaseline } from '#modals/BaselineModal'
import { openTaskByPath } from '#ui/ModalFactory'
import { rollupLabels } from '#ui/ProgressRuleFields'
import {
  type PlanStatus,
  type StateThresholds,
  type Temporal,
  dedupePeople,
  deviationText,
  formatDateLong,
  formatDateShort,
  parsePlainDate,
  percentText,
  stateReasons,
  t,
  tn,
  today
} from '@dotpm/core'
import {
  AvatarStack,
  Chip,
  CollapseToggle,
  type MetricStat,
  ProgressBar,
  renderMetricStrip,
  renderPlanBar,
  renderPlanState,
  renderSpanBar,
  safeAsync,
  setTooltip
} from '@dotpm/ui'
import { linkedRefs } from './linkedRefs'
import { renderCard } from './panels'
import { openNoteHere } from '#ui/openNote'
import { openProjectContextMenu } from './ProjectListRenderer'

const MAX_TASKS = 8

type OpenProject = (path: string, event: MouseEvent) => Promise<void>

/** Everything the plan panels show about a project, for a page to tell whether it has to redraw. */
export function planSignature(plugin: PMPlugin, ref: ProjectRef): string {
  const { index } = plugin
  const { baseline, keyMilestones, unbaselined, undated, ...plan } = index.planOf(ref)
  return JSON.stringify([
    plan,
    baseline && [baseline.path, baseline.version, baseline.date],
    keyMilestones.map(({ task, planned, delayDays }) => [task.title, planned, delayDays]),
    [unbaselined, undated].map((tasks) => tasks.map((task) => task.id)),
    index.spanOf(ref),
    index.thresholdsOf(ref)
  ])
}

function baselineButton(parent: HTMLElement, plugin: PMPlugin, ref: ProjectRef, again: boolean): ButtonComponent {
  return new ButtonComponent(parent)
    .setButtonText(t(again ? 'plan.resetBaseline' : 'plan.setBaseline'))
    .onClick(() => openBaseline(plugin, ref.path))
}

/** A project as a whole: how far it is, how far it should be, what lies between and what that means. */
export function renderPlanStrip(parent: HTMLElement, plugin: PMPlugin, ref: ProjectRef): void {
  const { index } = plugin
  const plan = index.planOf(ref)
  const thresholds = index.thresholdsOf(ref)
  const { baseline } = plan
  const { expected, deviation } = comparable(plan)
  const stats: MetricStat[] = [
    {
      label: t('plan.actual'),
      value: plan.actual === null ? '—' : percentText(plan.actual),
      sub: rollupLabels()[index.progressRollupOf(ref)],
      extra: (el) => {
        new ProgressBar(el).setValue(plan.actual ?? 0).setColor(ref.color)
      }
    }
  ]
  if (baseline) {
    stats.push(
      {
        label: t('plan.expected'),
        value: expected === null ? '—' : percentText(expected),
        sub: t('plan.baselineVersion', { version: String(baseline.version), date: formatDateLong(baseline.date) })
      },
      {
        label: t('plan.deviation'),
        value: deviation === null ? '—' : deviationText(deviation, thresholds)
      }
    )
  }
  stats.push({
    label: t('plan.state'),
    value: '',
    sub: baseline ? stateReasons(plan, thresholds).join(' · ') : t('plan.noBaselineHint'),
    extra: (el) => {
      renderPlanState(el, plan.state)
      if (!baseline) baselineButton(el, plugin, ref, false)
    }
  })
  renderMetricStrip(parent, stats).addClass('pm-plan-strip')
  renderGaps(parent, plugin, ref, plan)
}

/** What the baseline misses, with the way to put it right. */
function renderGaps(parent: HTMLElement, plugin: PMPlugin, ref: ProjectRef, plan: ProjectPlan): void {
  if (!plan.baseline) return
  const gaps: string[] = []
  if (plan.unbaselined.length) gaps.push(tn('plan.unbaselined', plan.unbaselined.length))
  if (plan.undated.length) gaps.push(tn('plan.undated', plan.undated.length))
  if (!gaps.length) return
  const row = parent.createDiv('pm-plan-gaps')
  row.createSpan({ text: gaps.join(' · ') })
  const link = row.createEl('button', { cls: 'pm-plan-link', text: t('plan.resetBaseline') })
  link.addEventListener('click', () => openBaseline(plugin, ref.path))
}

interface PlanFigures {
  actual: number | null
  expected: number | null
  deviation: number | null
  state: PlanStatus
}

/** Work without dates is taken to be where it should be, which isn't worth showing as a figure. */
const comparable = ({ state, expected, deviation }: PlanFigures): Pick<PlanFigures, 'expected' | 'deviation'> =>
  state === null ? { expected: null, deviation: null } : { expected, deviation }

/** The figures at the end of a row, each in a column of its own width so that rows compare. */
function renderFigures(
  row: HTMLElement,
  plan: PlanFigures,
  thresholds: StateThresholds,
  unplanned?: (cell: HTMLElement) => void
): void {
  const figures = row.createDiv('pm-plan-figures')
  const figure = (label: string, value: number | null, cls: string): void => {
    const cell = figures.createDiv(`pm-plan-figure ${cls}`)
    if (value === null) return
    cell.createSpan({ cls: 'pm-plan-figure-label', text: label })
    cell.createSpan({ text: percentText(value) })
  }
  const { expected, deviation } = comparable(plan)
  figure(t('plan.actual'), plan.actual, 'pm-plan-figure--actual')
  figure(t('plan.expected'), expected, 'pm-plan-figure--expected')
  const off = figures.createDiv('pm-plan-figure pm-plan-figure--deviation')
  if (deviation !== null) off.setText(deviationText(deviation, thresholds))
  else if (plan.state === 'no-baseline') unplanned?.(off)
  renderPlanState(figures.createDiv('pm-plan-figure pm-plan-figure--state'), plan.state)
}

/** A project's finished tasks out of all it has, and how many are past due, its sub-projects included. */
function renderTaskCount(side: HTMLElement, plugin: PMPlugin, ref: ProjectRef): void {
  const { done, total, overdue } = plugin.index.rollupSummary(ref)
  const count = side.createSpan('pm-plan-tasks')
  count.createSpan({ cls: 'pm-plan-figure-label', text: t('overview.tasks') })
  count.createSpan({ text: `${done}/${total}` })
  if (!overdue) return
  new Chip(side)
    .setLabel(tn('projectRow.overdue', overdue))
    .setVariant('solid')
    .setColor('var(--color-red)')
    .setSize('sm')
    .setStrong()
}

function renderArchived(name: HTMLElement, plugin: PMPlugin, ref: ProjectRef): void {
  if (!plugin.index.isArchived(ref.path)) return
  new Chip(name).setLabel(t('common.archived')).setVariant('outline').setSize('sm')
}

/** The days a set of rows covers, today among them. */
interface Axis {
  start: string
  end: string
  pos: (date: string) => number
}

function axisOver(spans: (ProjectSpan | null)[]): Axis | null {
  const now = today().toString()
  const dates = spans.flatMap((span) => (span ? [span.start, span.finish, span.forecast] : []))
  if (!dates.length) return null
  dates.push(now)
  const start = dates.reduce((a, b) => (b < a ? b : a))
  const end = dates.reduce((a, b) => (b > a ? b : a))
  const from = parsePlainDate(start)
  const to = parsePlainDate(end)
  if (!from || !to) return null
  const days = (date: Temporal.PlainDate): number => from.until(date, { largestUnit: 'day' }).days
  const total = Math.max(days(to), 1)
  return {
    start,
    end,
    pos: (date) => {
      const at = parsePlainDate(date)
      return at ? (days(at) / total) * 100 : 0
    }
  }
}

export interface PlanRowsOpts {
  plugin: PMPlugin
  /** Drawn in order; a `head` is followed by its `child` rows. */
  rows: { ref: ProjectRef; level?: 'head' | 'child' }[]
  title: string
  /** The project whose details are open. */
  selected: string | null
  onSelect: (path: string | null) => void
  openProject: OpenProject
}

/**
 * Projects under one another on one time axis: days, how much is done, today, and how that
 * compares with the plan. Picking a row opens its people, finish date and deliverables under it.
 */
export function renderPlanRows(parent: HTMLElement, opts: PlanRowsOpts): void {
  const { plugin } = opts
  const { index } = plugin
  if (!opts.rows.length) return
  const entries = opts.rows.map((row) => ({ ...row, span: index.spanOf(row.ref), plan: index.planOf(row.ref) }))
  const axis = axisOver(entries.map((entry) => entry.span))
  const late = entries.some(({ span }) => span && span.forecast > span.finish)
  const card = renderCard(parent, opts.title, late ? t('plan.legendLate') : '', 'pm-plan-card')

  const line = card.createDiv('pm-plan-row pm-plan-row--axis')
  line.toggleClass('pm-plan-row--undated', !axis)
  line.createDiv('pm-plan-name')
  line.createDiv('pm-plan-side').createSpan({ cls: 'pm-plan-column', text: t('overview.tasks') })
  const track = line.createDiv('pm-plan-track pm-plan-axis')
  if (axis) {
    const now = axis.pos(today().toString())
    if (now > 14) track.createSpan({ text: formatDateShort(axis.start) })
    if (now < 86) track.createSpan({ cls: 'pm-plan-axis-end', text: formatDateShort(axis.end) })
    const label = track.createSpan({ cls: 'pm-plan-axis-today', text: t('dates.today') })
    label.style.left = `${now}%`
    if (now <= 5) label.addClass('pm-plan-axis-today--start')
    if (now >= 95) label.addClass('pm-plan-axis-today--end')
  }
  // Named here only where the rows have no room to name each figure themselves.
  const columns = line.createDiv('pm-plan-figures')
  for (const key of ['actual', 'expected', 'deviation', 'state'] as const) {
    columns
      .createDiv(`pm-plan-figure pm-plan-figure--${key}`)
      .createSpan({ cls: 'pm-plan-column', text: t(`plan.${key}`) })
  }

  for (const { ref, level, span, plan } of entries) {
    const open = opts.selected === ref.path
    const row = card.createDiv('pm-plan-row pm-plan-row--project')
    if (level) row.addClass(`pm-plan-row--${level}`)
    row.toggleClass('is-open', open)
    const name = row.createDiv('pm-plan-name')
    const toggle = new CollapseToggle(name, {
      collapsed: !open,
      subject: t('plan.details'),
      onToggle: (event) => {
        event.stopPropagation()
        opts.onSelect(open ? null : ref.path)
      }
    })
    toggle.el.tabIndex = 0
    toggle.el.setAttr('role', 'button')
    toggle.el.setAttr('aria-expanded', String(open))
    toggle.el.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      opts.onSelect(open ? null : ref.path)
    })
    name.createSpan({ cls: 'pm-attention-dot' }).style.setProperty('--pm-glyph-color', ref.color)
    const link = name.createEl('button', { cls: 'pm-plan-title', text: ref.title })
    link.addEventListener(
      'click',
      safeAsync((event: MouseEvent) => {
        event.stopPropagation()
        return opts.openProject(ref.path, event)
      })
    )

    renderArchived(name, plugin, ref)
    renderTaskCount(row.createDiv('pm-plan-side'), plugin, ref)
    row.addEventListener('contextmenu', (event) => openProjectContextMenu(plugin, ref, event))

    const track = row.createDiv('pm-plan-track')
    if (axis && span) {
      renderSpanBar(track, {
        color: ref.color,
        start: axis.pos(span.start),
        finish: axis.pos(span.finish),
        forecast: axis.pos(span.forecast),
        today: axis.pos(today().toString()),
        actual: plan.actual ?? 0,
        tooltip: spanText(span, plan.baseline !== null)
      })
    } else {
      track.createSpan({ cls: 'pm-overview-muted', text: t('overview.noDates') })
    }
    renderFigures(row, plan, index.thresholdsOf(ref), (cell) => {
      const set = cell.createEl('button', { cls: 'pm-plan-link', text: t('plan.setBaseline') })
      set.addEventListener('click', (event) => {
        event.stopPropagation()
        openBaseline(plugin, ref.path)
      })
    })
    row.addEventListener('click', () => opts.onSelect(open ? null : ref.path))
    if (open) renderDetail(card, opts, ref, plan, span)
  }
}

function spanText(span: ProjectSpan, baseline: boolean): string {
  const range = t(baseline ? 'plan.barBaseline' : 'plan.barCurrent', {
    start: formatDateLong(span.start),
    finish: formatDateLong(span.finish)
  })
  return `${range} · ${t('plan.barForecast', { date: formatDateLong(span.forecast) })}`
}

function renderDetail(
  card: HTMLElement,
  opts: PlanRowsOpts,
  ref: ProjectRef,
  plan: ProjectPlan,
  span: ProjectSpan | null
): void {
  const { plugin } = opts
  const { index, app } = plugin
  const thresholds = index.thresholdsOf(ref)
  const detail = card.createDiv('pm-plan-detail')
  const facts = detail.createDiv('pm-plan-facts')
  const fact = (label: string): HTMLElement => {
    const cell = facts.createDiv('pm-plan-fact')
    cell.createSpan({ cls: 'pm-plan-figure-label', text: label })
    return cell
  }

  // Projects have no owner field: their members, or else whoever has open work in them.
  const assigned = index.openTasks(ref).flatMap((task) => task.assignees)
  const people = ref.teamMembers.length ? ref.teamMembers : dedupePeople(assigned, personKeyer(app))
  if (people.length) {
    const shown = linkedRefs(app, people, ref.path)
    const cell = fact(t('plan.people'))
    new AvatarStack(cell).setPeople(shown).setMax(4).setSize('sm')
    cell.createSpan({ text: shown.map((person) => person.name).join(', ') })
  }
  if (span) {
    const cell = fact(t('plan.expectedFinish'))
    cell.createSpan({ text: formatDateLong(span.forecast) })
    if (plan.baseline && span.finish !== span.forecast) {
      const planned = t('plan.baselineFinish', { date: formatDateLong(span.finish) })
      cell.createSpan({ cls: 'pm-overview-muted', text: planned })
    }
  }
  const reasons = plan.baseline ? stateReasons(plan, thresholds) : []
  if (reasons.length) fact(t('plan.state')).createSpan({ text: reasons.join(' · ') })
  if (!plan.baseline) baselineButton(facts, plugin, ref, false)
  renderGaps(detail, plugin, ref, plan)
  renderDeliverables(detail, opts, ref)
}

/** The project's own top-level work and its sub-projects, each held against its plan. */
function renderDeliverables(detail: HTMLElement, opts: PlanRowsOpts, ref: ProjectRef): void {
  const { plugin } = opts
  const { index, app } = plugin
  const plans = index.taskPlans(ref)
  const tasks = index.deliverablesOf(ref)
  const children = index.childRefs(ref.path, index.isArchived(ref.path) || plugin.settings.showArchivedProjects)
  if (!tasks.length && !children.length) return
  const list = detail.createDiv('pm-plan-list')

  const item = (
    title: string,
    open: (event: MouseEvent) => Promise<void>,
    people: string[],
    source: string,
    due: string,
    days: number,
    plan: PlanFigures,
    thresholds: StateThresholds,
    project?: ProjectRef
  ): void => {
    const row = list.createDiv('pm-plan-row')
    const name = row.createDiv('pm-plan-name')
    name.createEl('button', { cls: 'pm-plan-title', text: title }).addEventListener('click', safeAsync(open))
    // Every row gets every column, filled or not, so that the bars start and end together.
    const side = row.createDiv('pm-plan-side')
    if (project) {
      renderArchived(name, plugin, project)
      renderTaskCount(side, plugin, project)
      row.addEventListener('contextmenu', (event) => openProjectContextMenu(plugin, project, event))
    }
    if (people.length) {
      new AvatarStack(side.createSpan('pm-plan-people'))
        .setPeople(linkedRefs(app, people, source))
        .setMax(3)
        .setSize('sm')
    }
    const track = row.createDiv('pm-plan-track pm-plan-track--task')
    renderPlanBar(track, { color: ref.color, actual: plan.actual ?? 0, expected: comparable(plan).expected })
    track.createSpan({ cls: 'pm-plan-due', text: formatDateShort(due) })
    track.createSpan({ cls: 'pm-plan-late', text: days ? tn('plan.daysLate', days) : '' })
    renderFigures(row, plan, thresholds)
  }

  for (const child of children) {
    const due = index.spanOf(child)?.forecast ?? ''
    const open = (event: MouseEvent): Promise<void> => opts.openProject(child.path, event)
    item(
      child.title,
      open,
      child.teamMembers,
      child.path,
      due,
      0,
      index.planOf(child),
      index.thresholdsOf(child),
      child
    )
  }
  for (const task of tasks) {
    const plan = plans.get(task.id)
    if (!plan) continue
    const days = plan.expected === null ? 0 : (plan.delayDays ?? 0)
    const open = (): Promise<void> => openTaskByPath(plugin, task.path)
    item(task.title, open, task.assignees, task.path, task.due, days, plan, index.thresholdsOf(ref, task))
  }
}

/** What a project's baseline card shows, to tell when it has to be drawn again. */
export function baselineSignature(plugin: PMPlugin, ref: ProjectRef): string {
  const { index } = plugin
  const { unbaselined, undated } = index.planOf(ref)
  const named = (tasks: TaskRef[]): string[][] => tasks.map((task) => [task.path, task.title])
  return JSON.stringify([
    index.baselinesOf(ref).map((baseline) => [baseline.path, baseline.version, baseline.date, baseline.reason]),
    named(unbaselined),
    named(undated)
  ])
}

/** The baselines of a project, the way to set one, and the tasks that call for a new one. */
export function renderBaselineCard(card: HTMLElement, plugin: PMPlugin, ref: ProjectRef, leaf?: WorkspaceLeaf): void {
  const { index } = plugin
  const plan = index.planOf(ref)
  const { baseline } = plan
  const head = card.createDiv('pm-card-head pm-baseline-head')
  head.createSpan({ cls: 'pm-card-title', text: t('plan.heading') })
  head.createSpan({
    cls: 'pm-card-note',
    text: baseline
      ? t('plan.current', { version: String(baseline.version), date: formatDateLong(baseline.date) })
      : t('plan.noBaseline')
  })
  const button = baselineButton(head, plugin, ref, baseline !== null)
  if (!baseline) button.setCta()
  card.createDiv({ cls: 'pm-modal-hint', text: t('plan.headingHint') })

  const history = index.baselinesOf(ref).reverse()
  if (history.length) {
    const table = card.createDiv('pm-review-scroll').createEl('table', { cls: 'pm-review-table pm-baseline-table' })
    const header = table.createEl('thead').createEl('tr')
    for (const text of [t('plan.version'), t('plan.date'), t('plan.reason')]) header.createEl('th', { text })
    const body = table.createEl('tbody')
    for (const entry of history) {
      const row = body.createEl('tr')
      const link = row.createEl('td').createEl('button', { cls: 'pm-plan-link', text: `v${entry.version}` })
      setTooltip(link, t('plan.openNote', { version: String(entry.version) }))
      link.addEventListener(
        'click',
        safeAsync((event: MouseEvent) => openNoteHere(plugin, entry.path, event, leaf))
      )
      row.createEl('td', { text: formatDateLong(entry.date) })
      row.createEl('td', { text: entry.reason || (entry.version === 1 ? t('plan.firstBaseline') : '—') })
    }
  }

  const missing = (title: string, hint: string, tasks: TaskRef[]): void => {
    if (!tasks.length) return
    const note = card.createDiv('pm-plan-note')
    note.createDiv({ cls: 'pm-plan-note-title', text: title })
    note.createDiv({ cls: 'pm-overview-muted', text: hint })
    const names = note.createDiv('pm-plan-note-tasks')
    for (const task of tasks.slice(0, MAX_TASKS)) {
      const link = names.createEl('button', { cls: 'pm-plan-link', text: task.title })
      link.addEventListener(
        'click',
        safeAsync(() => openTaskByPath(plugin, task.path))
      )
    }
    if (tasks.length > MAX_TASKS) {
      names.createSpan({ cls: 'pm-overview-muted', text: t('panel.more', { count: tasks.length - MAX_TASKS }) })
    }
  }
  const undated = baseline ? plan.undated : index.undatedOf(ref)
  missing(tn('plan.unbaselined', plan.unbaselined.length), t('plan.unbaselinedHint'), plan.unbaselined)
  missing(tn(baseline ? 'plan.undated' : 'plan.undatedBefore', undated.length), t('plan.undatedHint'), undated)
}
