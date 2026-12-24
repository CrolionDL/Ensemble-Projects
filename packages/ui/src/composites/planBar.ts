import { setTooltip } from '#platform'

export interface PlanBarProps {
  color: string
  /** Percentages, 0-100. */
  actual: number
  /** Left out when there is no plan to hold it against. */
  expected: number | null
}

/** A progress bar with a tick where the work should be by now. */
export function renderPlanBar(parent: HTMLElement, props: PlanBarProps): HTMLElement {
  const bar = parent.createDiv('pm-plan-bar')
  bar.style.setProperty('--pm-plan-color', props.color)
  bar.createDiv('pm-plan-bar-fill').style.width = `${clamp(props.actual)}%`
  if (props.expected !== null) {
    bar.createDiv('pm-plan-bar-tick').style.left = `${clamp(props.expected)}%`
  }
  return bar
}

export interface SpanBarProps {
  color: string
  /** Places on the shared time axis, 0-100. */
  start: number
  finish: number
  /** Where it ends as things stand, drawn dashed when past `finish`. */
  forecast: number
  today: number
  /** Share of the bar that is filled, 0-100. */
  actual: number
  tooltip: string
}

/** One project on a time axis it shares with the rows around it: its days, how much is done, and today. */
export function renderSpanBar(parent: HTMLElement, props: SpanBarProps): HTMLElement {
  const track = parent.createDiv('pm-span')
  track.style.setProperty('--pm-plan-color', props.color)
  const place = (el: HTMLElement, from: number, to: number): void => {
    el.style.left = `${from}%`
    el.style.width = `${Math.max(to - from, 0)}%`
  }
  if (props.forecast > props.finish) place(track.createDiv('pm-span-late'), props.finish, props.forecast)
  const bar = track.createDiv('pm-span-bar')
  place(bar, props.start, props.finish)
  bar.createDiv('pm-span-fill').style.width = `${clamp(props.actual)}%`
  track.createDiv('pm-span-today').style.left = `${props.today}%`
  setTooltip(track, props.tooltip)
  return track
}

const clamp = (value: number): number => Math.max(0, Math.min(100, value))
