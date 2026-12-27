import { t } from '@dotpm/core'
import { setTooltip } from '#platform'
import { scaled } from '../gantt/TimelineConfig'
import { svgEl } from '../dom'

export interface MilestonePoint {
  name: string
  dateLabel: string
  /** Where the milestone sits on the track, 0-100. */
  pos: number
  state: 'done' | 'next' | 'plan'
  /** One the project's state hangs on. */
  key?: boolean
  /** How late it is against the baseline, in words. */
  late?: string
  /** How long its day has gone by with it unfinished, in words. */
  over?: string
  /** How far the tasks it depends on are, in words. */
  before?: string
  tooltip?: string
  /** Given, its dot and its name open it. */
  onOpen?: (event: MouseEvent | KeyboardEvent) => void
}

const LABEL_WIDTH = 104
const MAX_LABEL_WIDTH = 150
const LABEL_GAP = 10
const MIN_WIDTH = 320
/** Over everything else, for the label of today's line. */
const HEAD = 32
/** From the track to the names on either side: room for the lines to bend. */
const LEAD = 34
/** What a line runs straight for at either end, the dot included, before it bends. */
const STUB = 10

/** How much wider than the names alone need it a chart may get, to keep them on their own side of today. */
const MAX_STRETCH = 1.6

/**
 * The room one name can have, as a share of the chart's width, with names taking turns under
 * and over the track and each staying on its dot's side of today. `dots` and `today` are 0-100.
 */
export function roomPerName(dots: number[], today: number): number {
  const shares = [0, 1].flatMap((side) => {
    const mine = dots.filter((_, i) => i % 2 === side)
    const past = mine.filter((pos) => pos <= today).length
    return [past && today / 100 / past, mine.length - past && (1 - today / 100) / (mine.length - past)]
  })
  return Math.min(1, ...shares.filter((share) => share > 0))
}

/** Where a name stands: over or under the track, and its middle in pixels from the left. */
export interface LabelSpot {
  above: boolean
  x: number
}

/** The closest places to `wanted`, in order and `size` apart, between `from` and `to`. */
function spread(wanted: number[], size: number, from: number, to: number): number[] {
  // With the gaps taken out, this is the nearest line that never falls: neighbors out of order share their mean.
  const runs: { sum: number; count: number }[] = []
  for (const [i, x] of wanted.entries()) {
    runs.push({ sum: x - i * size, count: 1 })
    for (let last = runs.length - 1; last > 0; last--) {
      const [before, after] = [runs[last - 1], runs[last]]
      if (before.sum / before.count <= after.sum / after.count) break
      runs.splice(last - 1, 2, { sum: before.sum + after.sum, count: before.count + after.count })
    }
  }
  const room = Math.max(from, to - (wanted.length - 1) * size)
  return runs
    .flatMap(({ sum, count }) => Array.from({ length: count }, () => sum / count))
    .map((x, i) => Math.min(Math.max(x, from), room) + i * size)
}

/**
 * How many of a side's names go left of today's line: those of the dots before it, or as
 * close to that as there is room for. Null when they do not fit around it at all.
 */
function splitAt(dots: number[], width: number, size: number, today: number): number | null {
  // A hair short still counts: sizes are often picked to fill a side exactly.
  const holds = (room: number): number => Math.floor(room / size + 0.01)
  const most = holds(today)
  const least = dots.length - holds(width - today)
  if (least > most) return null
  return Math.min(Math.max(dots.filter((x) => x <= today).length, least, 0), most)
}

/**
 * Places the names of dots at `dots`, in pixels and in order. All go under the track while
 * they fit there as they are; otherwise they take turns under and over it, and make room for
 * each other sideways. None stands on `today`, where a line runs from top to bottom.
 */
export function placeLabels(dots: number[], width: number, size: number, today: number | null = null): LabelSpot[] {
  const [from, to] = [size / 2, width - size / 2]
  const fits =
    dots.every((x, i) => i === 0 || x - dots[i - 1] >= size) &&
    (today === null || splitAt(dots, width, size, today) !== null)
  const arrange = (side: number[]): number[] => {
    const left = today === null ? null : splitAt(side, width, size, today)
    if (today === null || left === null) return spread(side, size, from, to)
    return [
      ...spread(side.slice(0, left), size, from, today - size / 2),
      ...spread(side.slice(left), size, today + size / 2, to)
    ]
  }
  const sides = fits ? [dots, []] : [dots.filter((_, i) => i % 2 === 0), dots.filter((_, i) => i % 2 === 1)]
  const [under, over] = sides.map(arrange)
  return dots.map((_, i) => {
    if (fits) return { above: false, x: under[i] }
    const above = i % 2 === 1
    return { above, x: (above ? over : under)[Math.floor(i / 2)] }
  })
}

/**
 * Date-proportional milestone dots on one track. Today is a line through the whole chart,
 * labeled over everything else. Names stand under and over the track, clear of that line, each
 * tied to its dot by a line that bends where the name had to give way.
 */
export function renderMilestoneTimeline(
  parent: HTMLElement,
  points: MilestonePoint[],
  todayPos: number | null,
  todayDate = ''
): HTMLElement {
  const scroller = parent.createDiv('pm-timeline-scroll')
  const timeline = scroller.createDiv('pm-timeline')
  const perSide = Math.ceil(points.length / 2)
  const hasToday = todayPos !== null && todayPos >= 0 && todayPos <= 100
  // Names keep off today's line, which can cost each side the room of one.
  const slots = perSide + (hasToday ? 1 : 0)
  const tight = slots * (LABEL_WIDTH + LABEL_GAP)
  const share = hasToday
    ? roomPerName(
        points.map((point) => point.pos).sort((a, b) => a - b),
        todayPos
      )
    : 1
  const roomy = Math.min((LABEL_WIDTH + LABEL_GAP) / share, tight * MAX_STRETCH)
  const minWidth = Math.ceil(scaled(Math.max(tight, roomy, MIN_WIDTH)))
  timeline.style.setProperty('--pm-timeline-min-width', `${minWidth}px`)
  const lines = svgEl('svg', { class: 'pm-timeline-lines' })
  timeline.appendChild(lines)
  timeline.createDiv('pm-timeline-track')

  let flag: HTMLElement | null = null
  if (hasToday) {
    const past = timeline.createDiv('pm-timeline-past')
    past.style.setProperty('--pm-timeline-pos', `${todayPos}%`)
    timeline.prepend(past)
    const marker = timeline.createDiv('pm-timeline-today')
    marker.style.setProperty('--pm-timeline-pos', `${todayPos}%`)
    flag = marker.createSpan({ cls: 'pm-timeline-today-label', text: t('dates.today') })
    if (todayDate) flag.createSpan({ cls: 'pm-timeline-today-date', text: todayDate })
  }

  const drawn = [...points]
    .sort((a, b) => a.pos - b.pos)
    .map((point) => ({ point, ...renderPoint(timeline, point), line: svgEl('path', {}) }))
  for (const { line, label } of drawn) {
    lines.appendChild(line)
    label.addEventListener('mouseenter', () => line.classList.add('is-hover'))
    label.addEventListener('mouseleave', () => line.classList.remove('is-hover'))
  }

  const layout = (): void => {
    const width = Math.max(timeline.clientWidth, minWidth)
    const gap = scaled(LABEL_GAP)
    const room = Math.min(width / Math.max(slots, 1), width * share) - gap
    const size = Math.min(Math.max(room, scaled(LABEL_WIDTH)), scaled(MAX_LABEL_WIDTH))
    timeline.style.setProperty('--pm-timeline-label', `${size}px`)
    const dots = drawn.map(({ point }) => (point.pos / 100) * width)
    const todayX = hasToday ? (todayPos / 100) * width : null
    const spots = placeLabels(dots, width, size + gap, todayX)
    if (flag && todayX !== null) {
      // Centered on its line, except where that would run off the chart.
      const half = flag.offsetWidth / 2
      const x = Math.max(half, Math.min(todayX, width - half))
      flag.style.setProperty('--pm-timeline-shift', `${x - todayX}px`)
    }
    // Names differ in height, so the track goes where the tallest above it ends.
    const tallest = (above: boolean): number =>
      Math.max(0, ...drawn.filter((_, i) => spots[i].above === above).map(({ label }) => label.offsetHeight))
    const lead = scaled(LEAD)
    const axis = (hasToday ? scaled(HEAD) : 0) + tallest(true) + lead
    timeline.style.setProperty('--pm-timeline-axis', `${axis}px`)
    timeline.style.setProperty('--pm-timeline-height', `${axis + lead + tallest(false)}px`)
    const stub = scaled(STUB)
    for (const [i, { label, line }] of drawn.entries()) {
      const { above, x } = spots[i]
      label.toggleClass('pm-timeline-label--above', above)
      label.style.setProperty('--pm-timeline-x', `${x}px`)
      const way = above ? -1 : 1
      const [near, far, end] = [axis + way * stub, axis + way * (lead - stub), axis + way * (lead - scaled(3))]
      line.setAttribute('d', `M${dots[i]} ${axis} V${near} L${x} ${far} V${end}`)
    }
  }
  layout()
  // Off the page until its card is put in, and as wide as the pane from then on.
  if (typeof ResizeObserver !== 'undefined') {
    let seen = 0
    new ResizeObserver(() => {
      if (timeline.clientWidth === seen) return
      seen = timeline.clientWidth
      // A frame later: this changes the height, which would be reported again within the same one.
      window.requestAnimationFrame(layout)
    }).observe(timeline)
  }
  return timeline
}

function renderPoint(timeline: HTMLElement, point: MilestonePoint): { label: HTMLElement } {
  const states = [
    `pm-timeline-item--${point.state}`,
    point.key && 'pm-timeline-item--key',
    (point.late || point.over) && 'pm-timeline-item--late'
  ].filter((name): name is string => Boolean(name))
  const item = timeline.createDiv('pm-timeline-item')
  item.addClass(...states)
  item.style.setProperty('--pm-timeline-pos', `${point.pos}%`)
  const dot = item.createDiv('pm-timeline-dot')

  const label = item.createDiv('pm-timeline-label')
  label.createDiv({ cls: 'pm-timeline-name', text: point.name })
  label.createDiv({ cls: 'pm-timeline-date', text: point.dateLabel })
  // Names stop after two lines, so the whole of one is a hover away.
  setTooltip(label, [point.name, point.tooltip].filter(Boolean).join('\n'))
  if (point.before) label.createDiv({ cls: 'pm-timeline-before', text: point.before })
  if (point.key || point.late || point.over) {
    const notes = label.createDiv('pm-timeline-notes')
    if (point.key) notes.createSpan({ cls: 'pm-timeline-key', text: t('plan.keyShort') })
    if (point.late) notes.createSpan({ cls: 'pm-timeline-late', text: point.late })
    if (point.over) notes.createSpan({ cls: 'pm-timeline-over', text: point.over })
  }
  const { onOpen } = point
  if (onOpen) {
    for (const el of [dot, label]) {
      el.addClass('pm-timeline-link')
      el.addEventListener('click', onOpen)
    }
    setTooltip(dot, point.name)
    label.tabIndex = 0
    label.setAttr('role', 'button')
    label.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      onOpen(e)
    })
  }
  return { label }
}
