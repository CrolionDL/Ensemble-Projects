import { type PlanStatus, planStateLabel } from '@dotpm/core'
import { Chip } from '#primitives/Chip'

/** An icon and a word for each state, so that none is told by its color alone. */
const LOOKS: Record<'none' | NonNullable<PlanStatus>, { icon: string; color: string }> = {
  'on-track': { icon: 'circle-check', color: 'var(--color-green)' },
  attention: { icon: 'triangle-alert', color: 'var(--color-orange)' },
  delayed: { icon: 'octagon-alert', color: 'var(--color-red)' },
  'no-baseline': { icon: 'circle-dashed', color: 'var(--text-muted)' },
  none: { icon: 'minus', color: 'var(--text-muted)' }
}

export function renderPlanState(parent: HTMLElement, state: PlanStatus): Chip {
  const { icon, color } = LOOKS[state ?? 'none']
  const chip = new Chip(parent).setLabel(planStateLabel(state)).setLeadingIcon(icon).setColor(color).setVariant('solid')
  chip.el.addClass('pm-plan-state')
  return chip
}
