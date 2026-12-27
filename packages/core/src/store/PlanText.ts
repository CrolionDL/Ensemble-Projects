import { t, tn } from '../i18n'
import type { StateThresholds } from '../types'
import { type PlanStatus, judge } from './Plan'

const MAX_DECIMALS = 9

/** Past the last digits that adding up weights can get wrong. */
const NOTHING = 1e-9

const trimmed = (value: number, decimals: number): string => String(Number(value.toFixed(decimals)))

/** A percentage to one decimal at most, so that two of them and their difference read alike. */
export function percentText(value: number): string {
  return `${trimmed(value, 1)}%`
}

const lagStateOf = (lag: number, { attentionLag, delayedLag }: StateThresholds): PlanStatus =>
  judge(lag, null, { attentionLag, delayedLag, attentionDays: false, delayedDays: false })

/**
 * How far off plan, to one decimal, and to more where rounding would land on the other side
 * of a threshold: a lag of 5.04 under a limit of 5 reads 5.04, since "5" is still on track.
 */
export function pointsText(deviation: number, thresholds: StateThresholds): string {
  const size = Math.abs(deviation)
  const sign = deviation < 0 ? 1 : -1
  const state = lagStateOf(-deviation, thresholds)
  for (let decimals = 1; decimals < MAX_DECIMALS; decimals++) {
    const text = trimmed(size, decimals)
    if (lagStateOf(sign * Number(text), thresholds) === state) return text
  }
  return trimmed(size, MAX_DECIMALS)
}

/** "−10.6%" behind plan, "+3.1%" ahead of it, "0%" on it. */
export function deviationText(deviation: number, thresholds: StateThresholds): string {
  const points = pointsText(deviation, thresholds)
  if (Math.abs(deviation) <= NOTHING || points === '0') return '0%'
  return `${deviation < 0 ? '−' : '+'}${points}%`
}

export function planStateLabel(state: PlanStatus): string {
  switch (state) {
    case 'on-track':
      return t('plan.onTrack')
    case 'attention':
      return t('plan.attention')
    case 'delayed':
      return t('plan.delayed')
    case 'no-baseline':
      return t('plan.noBaseline')
    case null:
      return t('plan.notJudged')
  }
}

/** What a project's state is explained from. */
export interface JudgedPlan {
  deviation: number | null
  state: PlanStatus
  lagState: PlanStatus
  keyMilestones: readonly { task: { title: string }; delayDays: number | null }[]
}

/** Each thing that put a project's state where it is, the lag first. Empty when all is well. */
export function stateReasons(plan: JudgedPlan, thresholds: StateThresholds): string[] {
  if (plan.state === null) return [t('plan.notJudgedHint')]
  const reasons: string[] = []
  if (plan.deviation !== null && (plan.lagState === 'attention' || plan.lagState === 'delayed')) {
    reasons.push(`${t('plan.deviation')} ${deviationText(plan.deviation, thresholds)}`)
  }
  const late = plan.keyMilestones
    .flatMap(({ task, delayDays }) => (delayDays ? [{ title: task.title, days: delayDays }] : []))
    .sort((a, b) => b.days - a.days)
  if (late.length === 1) reasons.push(tn('plan.keyLate', late[0].days, { title: late[0].title }))
  else if (late.length) reasons.push(tn('plan.keysLate', late[0].days, { milestones: late.length }))
  return reasons
}

/** Limits set the wrong way round: work would be delayed before it needs attention. */
export function thresholdConflicts(thresholds: StateThresholds): ('lag' | 'days')[] {
  const { attentionLag, delayedLag, attentionDays, delayedDays } = thresholds
  const conflicts: ('lag' | 'days')[] = []
  if (attentionLag > delayedLag) conflicts.push('lag')
  if (attentionDays !== false && delayedDays !== false && attentionDays > delayedDays) conflicts.push('days')
  return conflicts
}
