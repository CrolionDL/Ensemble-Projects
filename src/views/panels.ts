import type PMPlugin from '#main'
import type { ProjectRef, TaskRef } from '#store'
import { renderCheckActions } from './checks'
import { openPredecessorsText, predecessorText } from '#ui/predecessors'
import { openTaskByPath } from '#ui/ModalFactory'
import { attachTaskRefMenu } from '#ui/TaskContextMenu'
import {
  Temporal,
  dateUrgency,
  formatDateLong,
  formatDateShort,
  isKeyMilestone,
  parsePlainDate,
  t,
  tn,
  today,
  statusCategory
} from '@dotpm/core'
import {
  type MilestonePoint,
  renderDueChip,
  renderMilestoneTimeline,
  safeAsync,
  setTooltip,
  IconButton,
  type MetricStat,
  Popover
} from '@dotpm/ui'

/** How far ahead "coming up" looks, in days. */
const LOOKAHEAD_DAYS = 14
const MAX_ROWS = 12

/** One titled block of a page. Every page builds its content out of these. */
export function renderCard(parent: HTMLElement, title: string, note = '', cls = ''): HTMLElement {
  const card = parent.createDiv(`pm-card ${cls}`.trim())
  const head = card.createDiv('pm-card-head')
  head.createSpan({ cls: 'pm-card-title', text: title })
  if (note) head.createSpan({ cls: 'pm-card-note', text: note })
  return card
}

/** Folds a card's rows, a level at a time, while any is open, else unfolds them all; beside its title. */
export function renderFoldAll(card: HTMLElement, anyOpen: boolean, onFold: (fold: boolean) => void): void {
  const holder = createDiv('pm-card-folds')
  new IconButton(holder)
    .setIcon(anyOpen ? 'chevrons-down-up' : 'chevrons-up-down')
    .setTooltip(t(anyOpen ? 'gantt.collapseLevel' : 'gantt.expandAll'))
    .onClick(() => onFold(anyOpen))
  card.querySelector('.pm-card-title')?.after(holder)
}

/** A small, faint dot for a task, a solid diamond for a milestone and a ringed one for a key milestone. */
export function renderTaskMark(parent: HTMLElement, task: TaskRef, color: string): void {
  const mark = parent.createSpan('pm-attention-dot')
  mark.style.setProperty('--pm-glyph-color', color)
  if (task.type !== 'milestone') {
    mark.addClass('pm-attention-dot--task')
    return
  }
  const key = isKeyMilestone(task)
  mark.addClass('pm-attention-dot--milestone')
  mark.toggleClass('pm-attention-dot--key', key)
  mark.setAttr('role', 'img')
  setTooltip(mark, t(key ? 'plan.keyMilestone' : 'chip.milestone'))
}

interface DueTask {
  task: TaskRef
  project: ProjectRef
}

/** A task due, opened by a click: its project where there is more than one, who has it and its date. */
function renderDueRow(parent: HTMLElement, plugin: PMPlugin, { task, project }: DueTask, named: boolean): void {
  const row = parent.createEl('button', { cls: 'pm-attention-row' })
  renderTaskMark(row, task, project.color)
  attachTaskRefMenu(row, plugin, { taskId: task.id, projectPath: project.path })
  const text = row.createSpan('pm-attention-text')
  const title = text.createSpan({ cls: 'pm-attention-title', text: task.title })
  title.toggleClass('pm-attention-title--milestone', task.type === 'milestone')
  if (named) text.createSpan({ cls: 'pm-attention-project', text: project.title })
  renderDueChip(row, formatDateShort(task.due), dateUrgency(task.due, task.due < today().toString()), 'sm')
  row.addEventListener(
    'click',
    safeAsync(() => openTaskByPath(plugin, task.path))
  )
}

/** The tasks a figure counts, beside the figure. */
export function openDueList(anchor: HTMLElement, plugin: PMPlugin, title: string, tasks: DueTask[]): void {
  Popover.show({ anchor, width: 340 }, (content) => {
    content.createDiv({ cls: 'pm-card-title pm-due-list-title', text: `${title} · ${tasks.length}` })
    const list = content.createDiv('pm-due-list')
    const named = new Set(tasks.map(({ project }) => project.path)).size > 1
    for (const entry of tasks) renderDueRow(list, plugin, entry, named)
  })
}

/** A figure for the strip that opens the tasks it counts. */
export function dueStat(plugin: PMPlugin, label: string, sub: string, tasks: DueTask[], alert = false): MetricStat {
  return {
    label,
    value: String(tasks.length),
    sub,
    alert: alert && tasks.length > 0,
    ...(tasks.length > 0 && {
      onOpen: (anchor: HTMLElement) => openDueList(anchor, plugin, label, tasks),
      openLabel: t('panel.openList')
    })
  }
}

/** The first of the rows, and the rest in place once asked for. */
function renderSome<T>(card: HTMLElement, rows: T[], render: (parent: HTMLElement, row: T) => void): void {
  for (const row of rows.slice(0, MAX_ROWS)) render(card, row)
  if (rows.length <= MAX_ROWS) return
  const rest = card.createDiv('pm-hidden')
  const more = card.createEl('button', { cls: 'pm-plan-link pm-attention-more' })
  const label = (open: boolean): void => {
    more.setText(open ? t('panel.showLess') : t('panel.showAll', { count: rows.length }))
    more.setAttr('aria-expanded', String(open))
  }
  label(false)
  more.addEventListener('click', () => {
    if (!rest.childElementCount) for (const row of rows.slice(MAX_ROWS)) render(rest, row)
    const open = rest.hasClass('pm-hidden')
    rest.toggleClass('pm-hidden', !open)
    label(open)
  })
}

/** The next milestone still ahead, today's included, and those that went by unfinished. */
export function nextMilestone(plugin: PMPlugin, refs: ProjectRef[]): { next: TaskRef | null; late: number } {
  const now = today().toString()
  const open = refs
    .flatMap((ref) => plugin.index.openTasks(ref))
    .filter((task) => task.type === 'milestone' && task.due !== '')
    .sort((a, b) => a.due.localeCompare(b.due))
  return { next: open.find((task) => task.due >= now) ?? null, late: open.filter((task) => task.due < now).length }
}

/** What is late and what is next, each row opening its task. */
export function renderAttention(parent: HTMLElement, plugin: PMPlugin, refs: ProjectRef[], scope = ''): void {
  const due = plugin.index.openTasksDue(refs, LOOKAHEAD_DAYS)
  const checks = plugin.index.checksDue(refs)
  const count = due.length + checks.length
  const note = [count ? String(count) : '', scope].filter(Boolean).join(' · ')
  const card = renderCard(parent, t('panel.attention'), note, 'pm-attention')
  if (!due.length) {
    card.createDiv({ cls: 'pm-overview-muted', text: t('panel.nothingDue', { days: LOOKAHEAD_DAYS }) })
  }
  renderSome(card, due, (host, entry) => renderDueRow(host, plugin, entry, refs.length > 1))
  if (!checks.length) return
  card.createDiv({ cls: 'pm-attention-heading', text: t('check.title') })
  renderSome(card, checks, (host, { task, project, days }) => {
    const line = host.createDiv('pm-check-row')
    const row = line.createEl('button', { cls: 'pm-attention-row' })
    renderTaskMark(row, task, project.color)
    attachTaskRefMenu(row, plugin, { taskId: task.id, projectPath: project.path })
    const text = row.createSpan('pm-attention-text')
    text.createSpan({ cls: 'pm-attention-title', text: task.title })
    if (refs.length > 1) text.createSpan({ cls: 'pm-attention-project', text: project.title })
    row.addEventListener(
      'click',
      safeAsync(() => openTaskByPath(plugin, task.path))
    )
    renderCheckActions(line, plugin, project, task, days)
  })
}

/** Every dated milestone of the projects on one track, so a parent shows each gate it is waiting on. */
export function renderMilestones(parent: HTMLElement, plugin: PMPlugin, refs: ProjectRef[], scope = ''): void {
  const { index } = plugin
  let cancelled = 0
  const dated = refs
    .flatMap((ref) => {
      const complete = index.completeStatuses(ref)
      const statuses = index.statusesOf(ref)
      const plans = index.taskPlans(ref)
      return index.taskRefs(ref.path).flatMap((task) => {
        const date = task.type === 'milestone' && !task.archived ? parsePlainDate(task.due) : null
        // Called off is neither delivered nor to come.
        if (date && statusCategory(statuses.find(({ id }) => id === task.status)) === 'cancelled') {
          cancelled++
          return []
        }
        // A plan without an expected completion belongs to a project without a baseline, or to cancelled work.
        const plan = plans.get(task.id)
        const days = plan && plan.expected !== null ? (plan.delayDays ?? 0) : 0
        return date ? [{ task, date, done: complete.has(task.status), days }] : []
      })
    })
    .sort((a, b) => Temporal.PlainDate.compare(a.date, b.date))

  const done = dated.filter((entry) => entry.done).length
  const note = [
    dated.length ? t('overview.milestonesDone', { done, total: dated.length }) : '',
    cancelled ? t('overview.milestonesCancelled', { count: cancelled }) : '',
    scope
  ]
    .filter(Boolean)
    .join(' · ')
  const section = renderCard(parent, t('overview.milestones'), note)
  if (dated.length === 0) {
    section.createDiv({ cls: 'pm-overview-muted', text: t('overview.noMilestones') })
    return
  }

  const now = today()
  const first = dated[0].date
  const last = dated[dated.length - 1].date
  const lo = Temporal.PlainDate.compare(now, first) < 0 ? now : first
  const hi = Temporal.PlainDate.compare(now, last) > 0 ? now : last
  const span = Math.max(lo.until(hi, { largestUnit: 'day' }).days, 1)
  const pad = Math.max(Math.round(span * 0.06), 1)
  const start = lo.subtract({ days: pad })
  const total = span + pad * 2
  const posOf = (date: Temporal.PlainDate): number =>
    Math.round((start.until(date, { largestUnit: 'day' }).days / total) * 1000) / 10

  let nextTaken = false
  const points: MilestonePoint[] = dated.map((entry) => {
    let state: MilestonePoint['state'] = 'plan'
    if (entry.done) {
      state = 'done'
    } else if (!nextTaken && entry.date.toString() >= now.toString()) {
      state = 'next'
      nextTaken = true
    }
    const over = entry.done ? 0 : entry.date.until(now, { largestUnit: 'day' }).days
    // Its own status settles a milestone, so what it waited on stops mattering there.
    const before = entry.done ? null : index.predecessorSummary(entry.task.dependencies)
    return {
      name: entry.task.title,
      dateLabel: formatDateLong(entry.task.due),
      pos: posOf(entry.date),
      state,
      key: isKeyMilestone(entry.task),
      onOpen: safeAsync(() => openTaskByPath(plugin, entry.task.path)),
      late: entry.days ? tn('plan.daysLate', entry.days) : undefined,
      over: over > 0 && !entry.days ? tn('milestone.daysOver', over) : undefined,
      before: before
        ? t('milestone.predecessorsShort', { done: before.done, total: before.total, percent: before.percent })
        : undefined,
      tooltip: before ? [predecessorText(before), openPredecessorsText(before)].filter(Boolean).join('\n') : undefined
    }
  })
  renderMilestoneTimeline(section, points, posOf(now), formatDateShort(now.toString()))
}
