import { ButtonComponent, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { openBaselineView } from '#modals/BaselineViewModal'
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
  today,
  workCalendar
} from '@dotpm/core'
import {
  Avatar,
  AvatarStack,
  Chip,
  type MetricStat,
  ProgressBar,
  renderMetricStrip,
  renderOverdueChip,
  renderPlanBar,
  renderPlanState,
  safeAsync,
  setTooltip
} from '@dotpm/ui'
import { projectOwners } from '#store/Distribution'
import { linkedRefs } from './linkedRefs'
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
    index.byDateCount(ref),
    index.thresholdsOf(ref)
  ])
}

function baselineButton(parent: HTMLElement, plugin: PMPlugin, ref: ProjectRef, again: boolean): ButtonComponent {
  return new ButtonComponent(parent)
    .setButtonText(t(again ? 'plan.resetBaseline' : 'plan.setBaseline'))
    .onClick(() => openBaseline(plugin, ref.path))
}

/** Says how many tasks a figure takes from their dates, so it isn't read as checked. Empty when none. */
export const byDateText = (count: number): string => (count ? tn('progress.byDateCount', count) : '')

/**
 * A project as a whole: how far it is, how far it should be, what lies between and what that
 * means, with whatever other figures the page has after them.
 */
export function renderPlanStrip(
  parent: HTMLElement,
  plugin: PMPlugin,
  ref: ProjectRef,
  more: MetricStat[] = [],
  leaf?: WorkspaceLeaf,
  /** Shows the sub-projects in a state. Given, the project's own state says how many are off plan. */
  onState?: (state: OffPlan) => void
): void {
  const { index } = plugin
  const plan = index.planOf(ref)
  const thresholds = index.thresholdsOf(ref)
  const { baseline } = plan
  const { expected, deviation } = comparable(plan)
  const stats: MetricStat[] = [
    {
      label: t('plan.actual'),
      value: plan.actual === null ? '—' : percentText(plan.actual),
      sub: [rollupLabels()[index.progressRollupOf(ref)], byDateText(index.byDateCount(ref))]
        .filter(Boolean)
        .join(' · '),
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
        links: [
          {
            text: t('plan.baselineVersion', {
              version: String(baseline.version),
              date: formatDateLong(baseline.date)
            }),
            onClick: () => openBaselineView(plugin, ref, baseline.version, leaf)
          },
          { text: t('plan.resetBaseline'), onClick: () => openBaseline(plugin, ref.path) }
        ]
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
  const under = onState
    ? offPlanStat(plugin, index.descendantRefs(ref.path, index.isArchived(ref.path)), onState)
    : null
  if (under) stats.push({ ...under, label: t('plan.subStates') })
  renderMetricStrip(parent, [...stats, ...more]).addClass('pm-plan-strip')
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

export type OffPlan = 'delayed' | 'attention'

export const projectsIn = (plugin: PMPlugin, refs: ProjectRef[], state: OffPlan): ProjectRef[] =>
  refs.filter((ref) => plugin.index.planOf(ref).state === state)

/** How many projects are off plan, each count showing which. Null when none is. */
export function offPlanStat(
  plugin: PMPlugin,
  refs: ProjectRef[],
  onState: (state: OffPlan) => void
): MetricStat | null {
  const counts = (['delayed', 'attention'] as const).flatMap((state) => {
    const { length: count } = projectsIn(plugin, refs, state)
    return count ? [{ state, count }] : []
  })
  if (!counts.length) return null
  return {
    label: t('plan.projectStates'),
    value: '',
    extra: (el) => {
      for (const { state, count } of counts) {
        const button = el.createEl('button', { cls: `pm-off-plan pm-off-plan--${state}` })
        button.setText(t(state === 'delayed' ? 'plan.countDelayed' : 'plan.countAttention', { count }))
        button.addEventListener('click', () => onState(state))
      }
    }
  }
}

export interface PlanFigures {
  actual: number | null
  expected: number | null
  deviation: number | null
  state: PlanStatus
}

/** Work without dates is taken to be where it should be, which isn't worth showing as a figure. */
export const comparable = ({ state, expected, deviation }: PlanFigures): Pick<PlanFigures, 'expected' | 'deviation'> =>
  state === null ? { expected: null, deviation: null } : { expected, deviation }

/** The figures at the end of a row, each in a column of its own width so that rows compare. */
function renderFigures(row: HTMLElement, plan: PlanFigures, thresholds: StateThresholds): void {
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
  renderPlanState(figures.createDiv('pm-plan-figure pm-plan-figure--state'), plan.state)
}

/** A project's finished tasks out of all it has, and how many are past due, its sub-projects included. */
function renderTaskCount(side: HTMLElement, plugin: PMPlugin, ref: ProjectRef): void {
  const { done, total, overdue } = plugin.index.rollupSummary(ref)
  const count = side.createSpan('pm-plan-tasks')
  count.createSpan({ cls: 'pm-plan-figure-label', text: t('overview.tasks') })
  count.createSpan({ text: `${done}/${total}` })
  if (overdue) renderOverdueChip(side, tn('projectRow.overdue', overdue))
}

interface Late {
  /** Days the task itself is over, 0 while it isn't. */
  days: number
  /** Late tasks somewhere under it. */
  under: number
}

/** Late tasks by the top-level task they are or belong to. */
function overdueByTop(all: TaskRef[], open: TaskRef[]): Map<string, Late> {
  const now = today()
  const byId = new Map(all.map((task) => [task.id, task]))
  const out = new Map<string, Late>()
  for (const task of open) {
    const due = parsePlainDate(task.due)
    const days = due ? due.until(now, { largestUnit: 'day' }).days : 0
    if (days <= 0) continue
    let top = task
    const seen = new Set([task.id])
    for (let up = byId.get(top.parentId ?? ''); up && !seen.has(up.id); up = byId.get(up.parentId ?? '')) {
      seen.add(up.id)
      top = up
    }
    const late = out.get(top.id) ?? { days: 0, under: 0 }
    if (top === task) late.days = days
    else late.under++
    out.set(top.id, late)
  }
  return out
}

/** On a task that is late, by how much; on one that isn't, how many under it are. */
function renderLate(side: HTMLElement, { days, under }: Late): void {
  if (!days && !under) return
  const label = days ? tn('dates.overdueDays', days) : tn('projectRow.overdue', under)
  const chip = renderOverdueChip(side, label)
  if (under) chip.setTooltip(tn('plan.overdueUnder', under))
}

function renderArchived(name: HTMLElement, plugin: PMPlugin, ref: ProjectRef): void {
  if (!plugin.index.isArchived(ref.path)) return
  new Chip(name).setLabel(t('common.archived')).setVariant('outline').setSize('sm')
}

/** The days a set of rows covers, today among them. */
export interface Axis {
  start: string
  end: string
  pos: (date: string) => number
}

export function axisOver(spans: (ProjectSpan | null)[]): Axis | null {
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

export function spanText(span: ProjectSpan, baseline: boolean): string {
  const range = t(span.own ? 'plan.barProject' : baseline ? 'plan.barBaseline' : 'plan.barCurrent', {
    start: formatDateLong(span.start),
    finish: formatDateLong(span.finish)
  })
  return [range, t('plan.barForecast', { date: formatDateLong(span.forecast) }), overrunText(span)]
    .filter(Boolean)
    .join(' · ')
}

/** How far a project's work runs past the last day set for it. Empty while it doesn't. */
export const overrunText = (span: ProjectSpan | null): string => (span?.overrun ? tn('plan.overrun', span.overrun) : '')

/** The working days until a project's last day. Empty once its tasks are done. */
export function projectDaysLeft(plugin: PMPlugin, ref: ProjectRef): string {
  const { done, total, cancelled } = plugin.index.rollupSummary(ref)
  if (total > cancelled && done >= total) return ''
  return workCalendar(plugin.settings).leftText(plugin.index.finishOf(ref))
}

/** A project's first and last day, with a warning where its work runs past them. */
export function renderProjectDates(parent: HTMLElement, span: ProjectSpan): void {
  const dates = parent.createSpan({ cls: 'pm-project-dates' })
  dates.createSpan({ text: `${formatDateLong(span.start)} – ${formatDateLong(span.finish)}` })
  const over = overrunText(span)
  if (over) dates.createSpan({ cls: 'pm-plan-late', text: over })
}

export interface PlanDetailOpts {
  plugin: PMPlugin
  openProject: OpenProject
  /** Whether its sub-projects are listed too; not where they are rows of their own. */
  listChildren: boolean
}

/** A project's people, finish date and deliverables, for under its row. */
export function renderPlanDetail(
  card: HTMLElement,
  opts: PlanDetailOpts,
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

  // Who answers for it, or else its members, or else whoever has open work in it.
  const assigned = index.openTasks(ref).flatMap((task) => task.assignees)
  const named = projectOwners(ref)
  const people = named.length ? named : dedupePeople(assigned, personKeyer(app))
  if (people.length) {
    const shown = linkedRefs(app, people, ref.path)
    const cell = fact(t('plan.people'))
    for (const { name, color, unresolved, onClick } of shown) {
      const avatar = new Avatar(cell).setFull().setColor(color).setName(name).setSize('sm')
      if (unresolved) avatar.setUnresolved(true)
      if (onClick) avatar.onClick(onClick)
    }
  }
  if (span?.own) renderProjectDates(fact(t('project.dates')), span)
  if (span) {
    const cell = fact(t('plan.expectedFinish'))
    cell.createSpan({ text: formatDateLong(span.forecast) })
    if (plan.baseline && !span.own && span.finish !== span.forecast) {
      const planned = t('plan.baselineFinish', { date: formatDateLong(span.finish) })
      cell.createSpan({ cls: 'pm-overview-muted', text: planned })
    }
  }
  const byDate = byDateText(index.byDateCount(ref))
  if (byDate) fact(t('plan.actual')).createSpan({ text: byDate })
  const reasons = plan.baseline ? stateReasons(plan, thresholds) : []
  if (reasons.length) fact(t('plan.state')).createSpan({ text: reasons.join(' · ') })
  if (!plan.baseline) baselineButton(facts, plugin, ref, false)
  renderGaps(detail, plugin, ref, plan)
  renderDeliverables(detail, opts, ref)
}

/** The project's own top-level work and its sub-projects, each held against its plan. */
function renderDeliverables(detail: HTMLElement, opts: PlanDetailOpts, ref: ProjectRef): void {
  const { plugin } = opts
  const { index, app } = plugin
  const plans = index.taskPlans(ref)
  const tasks = index.deliverablesOf(ref)
  // What the count of late tasks takes in is all found here: a milestone, or something under a task.
  const overdue = overdueByTop(index.taskRefs(ref.path), index.openTasks(ref))
  const listed = new Set(tasks.map((task) => task.id))
  const extra = index.taskRefs(ref.path).filter((task) => overdue.has(task.id) && !listed.has(task.id))
  const archived = index.isArchived(ref.path) || plugin.settings.showArchivedProjects
  const children = opts.listChildren ? index.childRefs(ref.path, archived) : []
  if (!tasks.length && !extra.length && !children.length) return
  const list = detail.createDiv('pm-plan-list')
  const head = list.createDiv('pm-plan-row pm-plan-row--axis')
  head.createDiv({ cls: 'pm-plan-name', text: t('plan.deliverable') })
  head.createDiv('pm-plan-side')
  head.createDiv('pm-plan-track')
  const names = head.createDiv('pm-plan-figures')
  for (const key of ['actual', 'expected', 'deviation', 'state'] as const) {
    names.createDiv({ cls: `pm-plan-figure pm-plan-figure--${key}`, text: t(`plan.${key}`) })
  }

  const item = (
    title: string,
    open: (event: MouseEvent) => Promise<void>,
    people: string[],
    source: string,
    due: string,
    days: number,
    plan: PlanFigures,
    thresholds: StateThresholds,
    late: { days: number; under: number },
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
    } else renderLate(side, late)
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
      projectOwners(child),
      child.path,
      due,
      0,
      index.planOf(child),
      index.thresholdsOf(child),
      { days: 0, under: 0 },
      child
    )
  }
  for (const task of [...tasks, ...extra]) {
    const plan = plans.get(task.id)
    if (!plan) continue
    const days = plan.expected === null ? 0 : (plan.delayDays ?? 0)
    const open = (): Promise<void> => openTaskByPath(plugin, task.path)
    const late = overdue.get(task.id) ?? { days: 0, under: 0 }
    item(task.title, open, task.assignees, task.path, task.due, days, plan, index.thresholdsOf(ref, task), late)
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
      setTooltip(link, t('baseline.view', { version: String(entry.version) }))
      link.addEventListener('click', () => openBaselineView(plugin, ref, entry.version, leaf))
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
    const show = (task: TaskRef): void => {
      const link = names.createEl('button', { cls: 'pm-plan-link', text: task.title })
      link.addEventListener(
        'click',
        safeAsync(() => openTaskByPath(plugin, task.path))
      )
    }
    for (const task of tasks.slice(0, MAX_TASKS)) show(task)
    if (tasks.length > MAX_TASKS) {
      const more = names.createEl('button', {
        cls: 'pm-plan-link pm-attention-more',
        text: t('panel.showAll', { count: tasks.length })
      })
      more.addEventListener('click', () => {
        more.remove()
        for (const task of tasks.slice(MAX_TASKS)) show(task)
      })
    }
  }
  const undated = baseline ? plan.undated : index.undatedOf(ref)
  missing(tn('plan.unbaselined', plan.unbaselined.length), t('plan.unbaselinedHint'), plan.unbaselined)
  missing(tn(baseline ? 'plan.undated' : 'plan.undatedBefore', undated.length), t('plan.undatedHint'), undated)
}
