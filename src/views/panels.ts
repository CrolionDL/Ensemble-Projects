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
  today
} from '@dotpm/core'
import {
  type MilestonePoint,
  renderDueChip,
  renderMilestoneTimeline,
  safeAsync,
  setTooltip,
  IconButton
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

/** What is late and what is next, each row opening its task. */
export function renderAttention(parent: HTMLElement, plugin: PMPlugin, refs: ProjectRef[]): void {
  const due = plugin.index.openTasksDue(refs, LOOKAHEAD_DAYS)
  const checks = plugin.index.checksDue(refs)
  const count = due.length + checks.length
  const card = renderCard(parent, t('panel.attention'), count ? String(count) : '', 'pm-attention')
  if (!due.length) {
    card.createDiv({ cls: 'pm-overview-muted', text: t('panel.nothingDue', { days: LOOKAHEAD_DAYS }) })
  }
  const now = today().toString()
  for (const { task, project } of due.slice(0, MAX_ROWS)) {
    const row = card.createEl('button', { cls: 'pm-attention-row' })
    renderTaskMark(row, task, project.color)
    attachTaskRefMenu(row, plugin, { taskId: task.id, projectPath: project.path })
    const text = row.createSpan('pm-attention-text')
    const title = text.createSpan({ cls: 'pm-attention-title', text: task.title })
    title.toggleClass('pm-attention-title--milestone', task.type === 'milestone')
    if (refs.length > 1) text.createSpan({ cls: 'pm-attention-project', text: project.title })
    renderDueChip(row, formatDateShort(task.due), dateUrgency(task.due, task.due < now), 'sm')
    row.addEventListener(
      'click',
      safeAsync(() => openTaskByPath(plugin, task.path))
    )
  }
  if (due.length > MAX_ROWS) {
    card.createDiv({ cls: 'pm-overview-muted', text: t('panel.more', { count: due.length - MAX_ROWS }) })
  }
  if (!checks.length) return
  card.createDiv({ cls: 'pm-attention-heading', text: t('check.title') })
  for (const { task, project, days } of checks.slice(0, MAX_ROWS)) {
    const line = card.createDiv('pm-check-row')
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
  }
  if (checks.length > MAX_ROWS) {
    card.createDiv({ cls: 'pm-overview-muted', text: t('panel.more', { count: checks.length - MAX_ROWS }) })
  }
}

/** Every dated milestone of the projects on one track, so a parent shows each gate it is waiting on. */
export function renderMilestones(parent: HTMLElement, plugin: PMPlugin, refs: ProjectRef[]): void {
  const { index } = plugin
  const dated = refs
    .flatMap((ref) => {
      const complete = index.completeStatuses(ref)
      const plans = index.taskPlans(ref)
      return index.taskRefs(ref.path).flatMap((task) => {
        const date = task.type === 'milestone' && !task.archived ? parsePlainDate(task.due) : null
        // A plan without an expected completion belongs to a project without a baseline, or to cancelled work.
        const plan = plans.get(task.id)
        const days = plan && plan.expected !== null ? (plan.delayDays ?? 0) : 0
        return date ? [{ task, date, done: complete.has(task.status), days }] : []
      })
    })
    .sort((a, b) => Temporal.PlainDate.compare(a.date, b.date))

  const done = dated.filter((entry) => entry.done).length
  const note = dated.length ? t('overview.milestonesDone', { done, total: dated.length }) : ''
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
    } else if (!nextTaken) {
      state = 'next'
      nextTaken = true
    }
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
      before: before
        ? t('milestone.predecessorsShort', { done: before.done, total: before.total, percent: before.percent })
        : undefined,
      tooltip: before ? [predecessorText(before), openPredecessorsText(before)].filter(Boolean).join('\n') : undefined
    }
  })
  renderMilestoneTimeline(section, points, posOf(now), formatDateShort(now.toString()))
}
