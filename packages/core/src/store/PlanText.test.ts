import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLocale } from '../i18n'
import { deviationText, percentText, planStateLabel, pointsText, stateReasons, thresholdConflicts } from './PlanText'
import { judge } from './Plan'

const LIMITS = { attentionLag: 5, delayedLag: 10, attentionDays: false, delayedDays: false } as const

beforeEach(() => setLocale('zh'))
afterEach(() => setLocale('en'))

describe('plan wording', () => {
  it('says which side of the plan a project is on', () => {
    expect(deviationText(-8.95, LIMITS)).toBe('落后 8.9 个百分点')
    expect(deviationText(3.14, LIMITS)).toBe('领先 3.1 个百分点')
    expect(deviationText(0, LIMITS)).toBe('与计划持平')
    expect(deviationText(-0.01, LIMITS)).toBe('与计划持平')
  })

  it('shows enough decimals for the number to agree with the state', () => {
    expect(pointsText(-5, LIMITS)).toBe('5')
    expect(pointsText(-5.04, LIMITS)).toBe('5.04')
    expect(pointsText(-5.0004, LIMITS)).toBe('5.0004')
    expect(pointsText(-9.96, LIMITS)).toBe('10')
    expect(pointsText(-10.04, LIMITS)).toBe('10.04')
    expect(pointsText(-0.01, { ...LIMITS, attentionLag: 0 })).toBe('0.01')
    expect(pointsText(5.04, LIMITS)).toBe('5')
  })

  it('never reads as a state other than the one judged, whatever the limits', () => {
    for (const attentionLag of [0, 4.96, 5, 5.05]) {
      const limits = { ...LIMITS, attentionLag }
      for (let i = 0; i < 2000; i++) {
        const lag = i * 0.0073
        const shown = Number(pointsText(-lag, limits))
        expect(judge(shown, null, limits)).toBe(judge(lag, null, limits))
      }
    }
  })

  it('writes percentages to one decimal at most', () => {
    expect([47, 57.59, 100, 0].map(percentText)).toEqual(['47%', '57.6%', '100%', '0%'])
  })

  it('names what a state comes from', () => {
    const plan = { deviation: -9, state: 'attention', lagState: 'attention', keyMilestones: [] } as const
    const milestone = (title: string, delayDays: number | null) => ({ task: { title }, delayDays })
    const late = [milestone('M1', 3), milestone('M2', 0), milestone('M3', null)]
    expect(stateReasons({ ...plan, keyMilestones: late }, LIMITS)).toEqual(['落后 9 个百分点', '关键里程碑“M1”晚 3 天'])
    expect(stateReasons({ ...plan, lagState: 'on-track', keyMilestones: late }, LIMITS)).toEqual([
      '关键里程碑“M1”晚 3 天'
    ])
    expect(stateReasons({ ...plan, keyMilestones: [...late, milestone('M4', 7)] }, LIMITS)[1]).toBe(
      '2 个关键里程碑晚于基线，最多晚 7 天'
    )
    expect(stateReasons({ ...plan, state: 'on-track', lagState: 'on-track' }, LIMITS)).toEqual([])
    expect(planStateLabel('no-baseline')).toBe('未定基线')
  })

  it('spots limits set the wrong way round', () => {
    expect(thresholdConflicts(LIMITS)).toEqual([])
    expect(thresholdConflicts({ ...LIMITS, attentionLag: 12 })).toEqual(['lag'])
    expect(thresholdConflicts({ ...LIMITS, attentionDays: 5, delayedDays: 3 })).toEqual(['days'])
    expect(thresholdConflicts({ ...LIMITS, attentionDays: 5 })).toEqual([])
  })
})
