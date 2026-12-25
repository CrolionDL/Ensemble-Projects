import {
  moveBoundary,
  moveWeight,
  setShare,
  setWeight,
  shareWeights,
  t,
  toPercents,
  weightedAverage,
  type ProgressShares
} from '@dotpm/core'

export interface BarPart {
  id: string
  title: string
  color: string
  /** 0-100. Null when nothing in it counts, which leaves it out. */
  value: number | null
}

export interface ShareBarOpts {
  parts: BarPart[]
  shares: ProgressShares | undefined
  /** Called once a drag, key press or typed number settles. */
  onChange: (shares: ProgressShares) => void
}

/** A parent project's split. Typing a number scales the other parts to fit. */
export function renderShareBar(container: HTMLElement, opts: ShareBarOpts): void {
  const { parts } = opts
  const ids = parts.map((part) => part.id)
  renderSplitBar(container, {
    parts,
    split: toPercents(shareWeights(ids, opts.shares)),
    move: moveBoundary,
    set: setShare,
    even: () => toPercents(ids.map(() => 1)),
    overall: (percent) => t('shares.overall', { percent }),
    onChange: (split) => opts.onChange(Object.fromEntries(ids.map((id, i) => [id, split[i]])))
  })
}

export interface WeightBarOpts {
  /** Tasks have no color of their own, so the bar hands them out. */
  parts: Omit<BarPart, 'color'>[]
  weights: number[]
  /** Called once a drag, key press or typed number settles, with every weight in order. */
  onChange: (weights: number[]) => void
  onEven: () => void
}

/** The weights of sibling tasks. Every edit changes as few tasks as it can. */
export function renderWeightBar(container: HTMLElement, opts: WeightBarOpts): void {
  renderSplitBar(container, {
    // Steps of the golden angle keep neighbours apart however many there are.
    parts: opts.parts.map((part, i) => ({ ...part, color: `hsl(${Math.round(210 + i * 137.5) % 360}, 45%, 50%)` })),
    split: opts.weights,
    move: moveWeight,
    set: setWeight,
    even: () => {
      opts.onEven()
      return null
    },
    overall: (percent) => t('weights.overall', { percent }),
    onChange: opts.onChange
  })
}

/** Under this many percent a segment is no wider than the handles beside it. */
const HANDLE_ROOM = 3

interface SplitBarOpts {
  parts: BarPart[]
  /** Relative weights. They are shown as percents of their sum. */
  split: number[]
  move: (split: number[], index: number, delta: number) => number[]
  set: (split: number[], index: number, percent: number) => number[]
  /** Null when the caller sees to it itself. */
  even: () => number[] | null
  overall: (percent: number) => string
  onChange: (split: number[]) => void
}

/**
 * One bar standing for a whole progress, a segment per part. Dragging a boundary trades
 * between its neighbours; the list below takes typed percentages.
 */
function renderSplitBar(container: HTMLElement, opts: SplitBarOpts): void {
  const { parts } = opts
  let split = opts.split
  const root = container.createDiv('pm-share')
  const bar = root.createDiv('pm-share-bar')
  const segments: { el: HTMLElement; label: HTMLElement }[] = []
  const handles: HTMLElement[] = []
  const inputs: HTMLInputElement[] = []

  const commit = (): void => opts.onChange(split)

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
      split = opts.move(drag.from, i, ((e.clientX - drag.x) / width) * 100)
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
      split = opts.move(split, i, direction * (e.shiftKey ? 10 : 1))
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
        split = opts.set(split, i, value)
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
    const next = opts.even()
    if (!next) return
    split = next
    draw()
    commit()
  })

  function draw(): void {
    let start = 0
    const percents = toPercents(split)
    percents.forEach((value, i) => {
      segments[i].el.style.width = `${value}%`
      segments[i].el.title = `${parts[i].title} ${value}%`
      // A name needs room; under that the number alone, and under that the list below.
      segments[i].label.setText(value >= 14 ? `${parts[i].title} ${value}%` : value >= 5 ? `${value}%` : '')
      inputs[i].value = String(value)
      start += value
      if (i >= handles.length) return
      handles[i].style.left = `${start}%`
      // One being dragged or moved by keys stays, or it would drop out of the hand holding it.
      const cramped = Math.min(value, percents[i + 1]) < HANDLE_ROOM && handles[i] !== activeDocument.activeElement
      handles[i].toggleClass('pm-share-handle--cramped', cramped)
      handles[i].setAttr('aria-valuenow', String(value))
      handles[i].setAttr('aria-valuemax', String(value + percents[i + 1]))
    })
    const counted = parts.flatMap((part, i) => (part.value === null ? [] : [{ value: part.value, weight: split[i] }]))
    overall.setText(opts.overall(Math.round(weightedAverage(counted) ?? 0)))
  }
  draw()
}
