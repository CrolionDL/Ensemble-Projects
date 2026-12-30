import { openPredecessorsText, predecessorText } from '#ui/predecessors'
import { Notice } from 'obsidian'
import { type Task, findTaskById, t } from '@dotpm/core'
import {
  PARENT_MILESTONE,
  svgEl,
  safeAsync,
  barAsideText,
  barColor,
  barSpan,
  drawDependencyArrows,
  drawMilestoneDiamond,
  drawMilestoneLabels,
  drawRowHover,
  drawTaskBar,
  ROW_HEIGHT,
  HEADER_HEIGHT,
  BAR_PADDING,
  BAR_BORDER_RADIUS,
  xToDate,
  getSnapPoints,
  snapX,
  scaled
} from '@dotpm/ui'
import { openTaskModal } from '#ui/ModalFactory'
import { attachTaskMenu } from '#ui/TaskContextMenu'
import { describeMilestone } from '../milestones'
import { attachBarDrag } from './GanttDragHandler'
import { attachLinkDot } from './GanttLinkHandler'
import { setLink } from './dependencyEdits'
import type { RendererContext } from './GanttRenderer'
import { PluginMenu } from '#ui/PluginMenu'

export function renderTaskBar(g: SVGGElement, task: Task, row: number, ctx: RendererContext): void {
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  if (!task.start && !task.due) {
    renderEmptyRowClickTarget(g, task, row, ctx)
    return
  }

  const color = barColor(ctx, ctx.statuses, task)
  drawRowHover(g, ctx, row)

  if (task.type === 'milestone') {
    renderMilestoneDiamond(g, task, row, color, ctx)
    return
  }

  const drawn = drawTaskBar(
    g,
    ctx,
    ctx.statuses,
    task,
    row,
    color,
    barAsideText(task, ctx.labelFields, ctx.labelSource),
    ctx.scope.progressOf(task.id),
    ctx.labelSource.priorities
  )
  if (!drawn) return
  const { barGroup, rect, x, y, width, height } = drawn
  attachTaskMenu(barGroup, task, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })

  const HANDLE_W = 8
  for (const side of ['left', 'right'] as const) {
    const hx = side === 'left' ? x : x + width - HANDLE_W
    const handle = svgEl('rect', {
      x: hx,
      y,
      width: HANDLE_W,
      height,
      rx: 3,
      ry: 3,
      class: 'pm-gantt-drag-handle',
      cursor: 'ew-resize'
    })
    ctx.cleanupFns.push(
      attachBarDrag({
        trigger: handle,
        rect,
        barGroup,
        task,
        side,
        x,
        width,
        cfg: ctx.cfg,
        drag: ctx.drag,
        plugin: ctx.plugin,
        project,
        onRefresh: ctx.onRefresh
      })
    )
    barGroup.appendChild(handle)
  }

  addLinkDots(barGroup, task, { left: x, right: x + width, middle: y + height / 2 }, ctx)

  if (task.start && task.due) {
    ctx.cleanupFns.push(
      attachBarDrag({
        trigger: rect,
        rect,
        barGroup,
        task,
        side: 'move',
        x,
        width,
        cfg: ctx.cfg,
        drag: ctx.drag,
        plugin: ctx.plugin,
        project,
        onRefresh: ctx.onRefresh
      })
    )
    rect.setAttribute('cursor', 'grab')
  } else {
    rect.setAttribute('cursor', 'pointer')
  }

  rect.addEventListener('click', () => {
    if (ctx.drag.dragMoved) {
      ctx.drag.dragMoved = false
      return
    }
    openTaskModal(ctx.plugin, project, { task, onSave: () => ctx.onRefresh() })
  })
}

/** A dot on each side to pull a dependency from, with more room to grab than it shows. */
function addLinkDots(
  group: SVGGElement,
  task: Task,
  { left, right, middle }: { left: number; right: number; middle: number },
  ctx: RendererContext
): void {
  group.setAttribute('data-task-id', task.id)
  const reach = scaled(10)
  for (const side of ['left', 'right'] as const) {
    const cx = side === 'left' ? left - reach : right + reach
    const dot = svgEl('g', { class: 'pm-gantt-link-dot' })
    dot.appendChild(svgEl('circle', { cx, cy: middle, r: reach, class: 'pm-gantt-link-dot-reach' }))
    dot.appendChild(svgEl('circle', { cx, cy: middle, r: scaled(5), class: 'pm-gantt-link-dot-mark' }))
    const tooltip = svgEl('title', {})
    tooltip.textContent = t(side === 'right' ? 'gantt.linkDotRight' : 'gantt.linkDotLeft')
    dot.appendChild(tooltip)
    attachLinkDot(dot, task.id, side, { x: cx, y: middle }, ctx)
    group.appendChild(dot)
  }
}

function renderEmptyRowClickTarget(g: SVGGElement, task: Task, row: number, ctx: RendererContext): void {
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  const rowY = HEADER_HEIGHT + row * ROW_HEIGHT

  const hitArea = svgEl('rect', {
    x: 0,
    y: rowY,
    width: ctx.cfg.totalWidth,
    height: ROW_HEIGHT,
    fill: 'transparent',
    cursor: 'cell',
    class: 'pm-gantt-empty-row-hit'
  })

  const previewY = rowY + BAR_PADDING
  const previewH = ROW_HEIGHT - BAR_PADDING * 2
  const previewW = Math.max(ctx.cfg.dayWidth, 8)
  const preview = svgEl('rect', {
    x: 0,
    y: previewY,
    width: previewW,
    height: previewH,
    rx: BAR_BORDER_RADIUS,
    ry: BAR_BORDER_RADIUS,
    class: 'pm-gantt-empty-row-preview',
    'pointer-events': 'none'
  })
  preview.classList.add('pm-hidden')

  attachTaskMenu(hitArea, task, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })
  g.appendChild(hitArea)
  g.appendChild(preview)

  const snapPoints = getSnapPoints(ctx.cfg)
  const snapThreshold = ctx.cfg.dayWidth * 0.4

  hitArea.addEventListener('mousemove', (e: MouseEvent) => {
    const svgRect = ctx.svgEl.getBoundingClientRect()
    const rawX = e.clientX - svgRect.left
    const snapped = snapX(rawX, snapPoints, snapThreshold)
    preview.setAttribute('x', String(snapped))
    preview.classList.remove('pm-hidden')
  })

  hitArea.addEventListener('mouseleave', () => {
    preview.classList.add('pm-hidden')
  })

  hitArea.addEventListener(
    'click',
    safeAsync(async (e: MouseEvent) => {
      const svgRect = ctx.svgEl.getBoundingClientRect()
      const rawX = e.clientX - svgRect.left
      const snapped = snapX(rawX, snapPoints, snapThreshold)
      const iso = xToDate(ctx.cfg, snapped).toString()

      try {
        await ctx.plugin.store.updateTask(project, task.id, { start: iso, due: iso })
      } catch (err) {
        new Notice(t('gantt.setDatesFailed'))
        console.error('GanttTaskBarRenderer: click-to-set-dates failed', err)
        return
      }
      await ctx.plugin.store.scheduleAfterChange(project, task.id)
      await ctx.onRefresh()
    })
  )

  const tt = svgEl('title', {})
  tt.textContent = t('gantt.clickToSetDates')
  hitArea.appendChild(tt)
}

function renderMilestoneDiamond(g: SVGGElement, task: Task, row: number, color: string, ctx: RendererContext): void {
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  const before = ctx.plugin.index.predecessorSummary(task.dependencies)
  const notes = before ? [predecessorText(before), openPredecessorsText(before)].filter(Boolean) : []
  const ofParent = ctx.scope.isParents(task.id)
  if (ofParent) notes.unshift(t('milestones.ofParent', { title: project.title }))
  const group = svgEl('g', { class: ofParent ? `pm-gantt-bar-group ${PARENT_MILESTONE}` : 'pm-gantt-bar-group' })
  g.appendChild(group)
  const whole = ctx.scope.whole(task)
  attachTaskMenu(group, whole, { plugin: ctx.plugin, project, onRefresh: ctx.onRefresh })
  const diamond = drawMilestoneDiamond(group, ctx, task, row, color, notes)
  const span = barSpan(ctx, task)
  // One that is only a guest here takes no links: they are drawn between the tasks in view.
  if (span && ctx.scope.taskById(task.id)) {
    addLinkDots(group, task, { ...span, middle: HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2 }, ctx)
  }
  diamond?.addEventListener('click', () => {
    openTaskModal(ctx.plugin, project, { task: whole, onSave: () => ctx.onRefresh() })
  })
}

export function renderMilestoneLabels(ctx: RendererContext): void {
  const { scope } = ctx
  drawMilestoneLabels(ctx, ctx.rows.tasks, ctx.rows.count, {
    dividers: ctx.dividers,
    isParents: (task) => scope.isParents(task.id),
    describe: (task) => describeMilestone(task, scope),
    onOpen: (task) => {
      const project = scope.projectOf(task.id)
      const whole = project && findTaskById(project, task.id)
      if (whole) openTaskModal(ctx.plugin, project, { task: whole, onSave: () => ctx.onRefresh() })
    }
  })
}

/** The arrows, each with a wider unseen line behind the bars that opens a menu to remove it. */
export function renderDependencyArrows(ctx: RendererContext): void {
  const arrows = drawDependencyArrows(ctx, ctx.rows.tasks)
  const bars = ctx.svgEl.querySelector('.pm-gantt-bars')
  if (!bars) return
  // Under the bars and dots, which keep their own clicks, but over the row highlight.
  const hovers = svgEl('g', {})
  bars.querySelectorAll(':scope > .pm-gantt-row-hover').forEach((hover) => hovers.appendChild(hover))
  const hits = svgEl('g', { class: 'pm-gantt-arrow-hits' })
  bars.before(hovers, hits)

  for (const { path, from, to } of arrows) {
    const names = { from: from.title, to: to.title }
    const hit = svgEl('path', { d: path.getAttribute('d') ?? '', class: 'pm-gantt-arrow-hit' })
    const tooltip = svgEl('title', {})
    tooltip.textContent = t('gantt.arrowHint', names)
    hit.appendChild(tooltip)
    hit.addEventListener('mouseenter', () => path.classList.add('pm-gantt-arrow--hover'))
    hit.addEventListener('mouseleave', () => path.classList.remove('pm-gantt-arrow--hover'))
    hit.addEventListener('click', (e: MouseEvent) => {
      const project = ctx.scope.projectOf(to.id)
      if (!project) return
      const remove = safeAsync(() => setLink(ctx.plugin, project, { from: from.id, to: to.id }, false, ctx.onRefresh))
      new PluginMenu()
        .addItem((item) => item.setTitle(t('gantt.removeLink', names)).setIcon('unlink').onClick(remove))
        .showAtMouseEvent(e)
    })
    hits.appendChild(hit)
  }
}
