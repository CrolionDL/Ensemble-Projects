export interface MetricStat {
  label: string
  value: string
  sub?: string
  /** Rendered beside the value: a progress bar, a chip, whatever the caller composes. */
  extra?: (parent: HTMLElement) => void
  /** Rendered after the note under the value: links to what it speaks of. */
  links?: { text: string; onClick: () => void }[]
  alert?: boolean
  /** Given, the value is a button that opens what it counts. */
  onOpen?: (anchor: HTMLElement) => void
  openLabel?: string
}

/** The stats row at the top of a project overview: one bordered shell, one cell per stat. */
export function renderMetricStrip(parent: HTMLElement, stats: MetricStat[]): HTMLElement {
  const strip = parent.createDiv('pm-metric-strip')
  for (const stat of stats) {
    const cell = strip.createDiv('pm-metric')
    cell.createDiv({ cls: 'pm-metric-label', text: stat.label })
    const value = cell.createDiv('pm-metric-value')
    if (stat.alert) value.addClass('pm-metric-value--alert')
    const { onOpen } = stat
    if (onOpen) {
      const button = value.createEl('button', { cls: 'pm-metric-open', text: stat.value })
      if (stat.openLabel) button.setAttr('aria-label', `${stat.value} · ${stat.openLabel}`)
      button.addEventListener('click', () => onOpen(button))
    } else if (stat.value) value.createSpan({ text: stat.value })
    stat.extra?.(value)
    if (!stat.sub && !stat.links?.length) continue
    const sub = cell.createDiv({ cls: 'pm-metric-sub', text: stat.sub ?? '' })
    for (const link of stat.links ?? []) {
      sub.createEl('button', { cls: 'pm-plan-link', text: link.text }).addEventListener('click', link.onClick)
    }
  }
  return strip
}
