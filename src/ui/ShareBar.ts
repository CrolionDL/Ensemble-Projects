import { moveBoundary, setShare, shareWeights, t, toPercents, weightedAverage, type ProgressShares } from '@dotpm/core'
import type { ProgressPart } from '#store'

export interface ShareBarOpts {
  parts: ProgressPart[]
  shares: ProgressShares | undefined
  /** Called once a drag, key press or typed number settles. */
  onChange: (shares: ProgressShares) => void
}

/**
 * One bar standing for a parent project's whole progress, a segment per part. Dragging a
 * boundary trades between its neighbours; typing a number scales the other parts.
 */
export function renderShareBar(container: HTMLElement, opts: ShareBarOpts): void {
  const { parts } = opts
  const weights = shareWeights(
    parts.map((part) => part.id),
    opts.shares
  )
  let split = toPercents(weights)
  const root = container.createDiv('pm-share')
  const bar = root.createDiv('pm-share-bar')
  const segments: { el: HTMLElement; label: HTMLElement }[] = []
  const handles: HTMLElement[] = []
  const inputs: HTMLInputElement[] = []

  const commit = (): void => opts.onChange(Object.fromEntries(parts.map((part, i) => [part.id, split[i]])))

  parts.forEach((part, i) => {
    const el = bar.createDiv('pm-share-segment')
    el.style.setProperty('--pm-share-color', part.color)
    segments.push({ el, label: el.createSpan({ cls: 'pm-share-segment-label' }) })
    if (i === parts.length - 1) return

    const handle = bar.createDiv('pm-share-handle')
    handles.push(handle)
    handle.tabIndex = 0
    handle.setAttr('role', 'slider')
    handle.setAttr('aria-label', t('shares.boundary', { left: part.title, right: parts[i + 1].title }))
    handle.setAttr('aria-valuemin', '0')
    let drag: { x: number; from: number[] } | null = null
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      handle.focus()
      handle.setPointerCapture(e.pointerId)
      drag = { x: e.clientX, from: split }
    })
    handle.addEventListener('pointermove', (e) => {
      const width = bar.getBoundingClientRect().width
      if (!drag || !width) return
      split = moveBoundary(drag.from, i, ((e.clientX - drag.x) / width) * 100)
      draw()
    })
    handle.addEventListener('pointerup', () => {
      const moved = drag !== null && drag.from.some((value, at) => value !== split[at])
      drag = null
      if (moved) commit()
    })
    handle.addEventListener('pointercancel', () => {
      if (drag) split = drag.from
      drag = null
      draw()
    })
    handle.addEventListener('keydown', (e) => {
      const direction = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!direction) return
      e.preventDefault()
      split = moveBoundary(split, i, direction * (e.shiftKey ? 10 : 1))
      draw()
      commit()
    })
  })

  const list = root.createDiv('pm-share-list')
  parts.forEach((part, i) => {
    const row = list.createDiv('pm-share-row')
    row.createSpan('pm-share-dot').style.setProperty('--pm-share-color', part.color)
    row.createSpan({ cls: 'pm-share-name', text: part.title })
    row.createSpan({
      cls: 'pm-share-note',
      text:
        part.value === null ? t('shares.nothingCounts') : t('shares.partProgress', { percent: Math.round(part.value) })
    })
    const input = row.createEl('input', { type: 'number', cls: 'pm-input pm-share-input' })
    input.min = '0'
    input.max = '100'
    input.setAttr('aria-label', t('shares.shareOf', { title: part.title }))
    input.addEventListener('change', () => {
      const value = Number(input.value)
      if (input.value.trim() !== '' && Number.isFinite(value)) {
        split = setShare(split, i, value)
        commit()
      }
      draw()
    })
    inputs.push(input)
    row.createSpan({ text: '%' })
  })

  const footer = root.createDiv('pm-share-footer')
  const overall = footer.createSpan('pm-share-overall')
  const even = footer.createEl('button', { text: t('shares.even') })
  even.addEventListener('click', () => {
    split = toPercents(parts.map(() => 1))
    draw()
    commit()
  })

  function draw(): void {
    let start = 0
    split.forEach((value, i) => {
      segments[i].el.style.width = `${value}%`
      segments[i].el.title = `${parts[i].title} ${value}%`
      // A name needs room; under that the number alone, and under that the list below.
      segments[i].label.setText(value >= 14 ? `${parts[i].title} ${value}%` : value >= 5 ? `${value}%` : '')
      inputs[i].value = String(value)
      start += value
      if (i >= handles.length) return
      handles[i].style.left = `${start}%`
      handles[i].setAttr('aria-valuenow', String(value))
      handles[i].setAttr('aria-valuemax', String(value + split[i + 1]))
    })
    const counted = parts.flatMap((part, i) => (part.value === null ? [] : [{ value: part.value, weight: split[i] }]))
    overall.setText(t('shares.overall', { percent: Math.round(weightedAverage(counted) ?? 0) }))
  }
  draw()
}
