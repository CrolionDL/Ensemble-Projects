import type { WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { ProjectRef } from '#store'
import { openSnapshot } from '#modals/SnapshotModal'
import {
  deviationText,
  formatDateLong,
  formatDateShort,
  percentText,
  planStateLabel,
  t,
  thresholdsText,
  today,
  weeksUpTo
} from '@dotpm/core'
import { CollapseToggle, setTooltip } from '@dotpm/ui'
import { openSnapshotView } from '#modals/SnapshotViewModal'
import { type Reading, weeklyReadings } from './heatReadings'
import { renderCard, renderFoldAll } from './panels'

const WEEKS = 12

export interface HeatRow {
  ref: ProjectRef
  level?: 'head' | 'child'
}

/** For a page to tell whether the heat map has to be drawn again. */
export function heatmapSignature(plugin: PMPlugin, refs: ProjectRef[]): string {
  return JSON.stringify(refs.map((ref) => plugin.index.snapshotsOf(ref).map((snapshot) => snapshot.path)))
}

/**
 * Projects by weeks, from saved snapshots alone: figures, states and colors are those of the
 * day, by the rules of the day. Draws nothing until there is a snapshot.
 */
export function renderHeatmap(
  parent: HTMLElement,
  plugin: PMPlugin,
  rows: HeatRow[],
  leaf: WorkspaceLeaf,
  { scopePath, redraw }: { scopePath?: string; redraw: () => void }
): void {
  const entries = rows.map((row) => ({
    ...row,
    weeks: weeklyReadings(plugin.index.snapshotsOf(row.ref), row.ref.id)
  }))
  if (!entries.some((entry) => entry.weeks.size)) return
  const card = renderCard(parent, t('heatmap.title'), t('heatmap.note'), 'pm-heat-card')
  const save = card.querySelector('.pm-card-head')?.createEl('button', {
    cls: 'pm-plan-link pm-heat-save',
    text: t('snapshot.save')
  })
  save?.addEventListener('click', () => openSnapshot(plugin, scopePath))

  // Each head with the rows up to the next one under it.
  const heads: { path: string; children: number }[] = []
  for (const { ref, level } of rows) {
    if (level === 'head') heads.push({ path: ref.path, children: 0 })
    else if (level === 'child' && heads.length) heads[heads.length - 1].children++
  }
  const foldable = heads.flatMap(({ path, children }) => (children ? [path] : []))
  const setFolded = (paths: string[], folded: boolean): void => {
    void plugin.setCollapsed('collapsedHeat', paths, folded)
    redraw()
  }
  if (foldable.length) {
    const anyOpen = foldable.some((path) => !plugin.settings.collapsedHeat.includes(path))
    renderFoldAll(card, anyOpen, (fold) => setFolded(foldable, fold))
  }

  const columns = weeksUpTo(today().toString(), WEEKS)
  const scroll = card.createDiv('pm-heat-scroll')
  const table = scroll.createEl('table', { cls: 'pm-heat' })
  const head = table.createEl('thead').createEl('tr')
  head.createEl('th', { text: t('common.project'), attr: { scope: 'col' } })
  for (const week of columns) {
    const cell = head.createEl('th', { text: formatDateShort(week), attr: { scope: 'col' } })
    setTooltip(cell, t('heatmap.weekOf', { date: formatDateLong(week) }))
  }
  const body = table.createEl('tbody')
  let folded = false
  for (const { ref, level, weeks } of entries) {
    if (level === 'child' && folded) continue
    if (level === 'head') folded = foldable.includes(ref.path) && plugin.settings.collapsedHeat.includes(ref.path)
    const row = body.createEl('tr')
    if (level) row.addClass(`pm-heat-row--${level}`)
    const name = row.createEl('th', { attr: { scope: 'row' } }).createDiv('pm-heat-name')
    if (level === 'head' && foldable.includes(ref.path)) {
      const collapsed = folded
      new CollapseToggle(name, {
        collapsed,
        subject: ref.title,
        onToggle: () => setFolded([ref.path], !collapsed)
      })
    } else if (level === 'head' && foldable.length) name.createSpan('pm-heat-fold-space')
    name.createSpan({ cls: 'pm-attention-dot' }).style.setProperty('--pm-glyph-color', ref.color)
    name.createSpan({ cls: 'pm-heat-title', text: ref.title })
    for (const week of columns) renderReading(row.createEl('td'), plugin, ref, weeks.get(week), leaf)
  }
  // Short of room, the latest weeks are the ones to see.
  scroll.scrollLeft = scroll.scrollWidth
}

function renderReading(
  cell: HTMLElement,
  plugin: PMPlugin,
  ref: ProjectRef,
  reading: Reading | undefined,
  leaf: WorkspaceLeaf
): void {
  if (!reading) {
    cell.createDiv({ cls: 'pm-heat-cell pm-heat-cell--empty', attr: { 'aria-label': t('heatmap.empty') } })
    return
  }
  const { snapshot, project } = reading
  const { deviation, actual, expected } = project
  const button = cell.createEl('button', {
    cls: `pm-heat-cell pm-heat-cell--${project.state ?? 'none'}`,
    text: deviation === null ? '—' : deviationText(deviation, project)
  })
  const lines = [`${t('heatmap.takenOn', { date: formatDateLong(snapshot.date) })} · ${planStateLabel(project.state)}`]
  if (actual !== null) lines.push(`${t('plan.actual')} ${percentText(actual)}`)
  if (expected !== null && deviation !== null) {
    lines.push(
      `${t('plan.expected')} ${percentText(expected)}`,
      `${t('plan.deviation')} ${deviationText(deviation, project)}`
    )
  }
  if (project.state !== project.lagState) lines.push(t('heatmap.keyLate'))
  lines.push(`${t('plan.thresholds')}: ${thresholdsText(project)}`)
  setTooltip(button, lines.join('\n'))
  button.addEventListener('click', () => openSnapshotView(plugin, { ref, snapshotId: snapshot.id, leaf }))
}
