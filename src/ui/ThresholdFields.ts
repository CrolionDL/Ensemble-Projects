import type PMPlugin from '#main'
import {
  type MessageKey,
  type StateThresholds,
  STATE_THRESHOLDS,
  resolveThresholds,
  t,
  thresholdConflicts
} from '@dotpm/core'
import type { ProjectRef } from '#store'
import { IconButton, renderPropRow } from '@dotpm/ui'
import { renderRuleInput } from './ProgressRuleFields'

export const thresholdLabel = (key: keyof StateThresholds): string => t(`plan.${key}`)

type Limit = number | false

const isDays = (key: keyof StateThresholds): boolean => key === 'attentionDays' || key === 'delayedDays'

/** Points take decimals; days are whole, or off. */
export function parseLimit(key: keyof StateThresholds, text: string): Limit | undefined {
  const typed = text.trim().toLowerCase()
  if (!typed) return undefined
  if (isDays(key)) {
    if (typed === 'off' || typed === t('plan.thresholdOff').toLowerCase()) return false
    return /^\d+$/.test(typed) && Number(typed) <= 36500 ? Number(typed) : undefined
  }
  const value = Number(typed)
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : undefined
}

export const limitHint = (key: keyof StateThresholds): MessageKey =>
  isDays(key) ? 'plan.daysInvalid' : 'plan.lagInvalid'

const limitText = (value: Limit): string => (value === false ? t('plan.thresholdOff') : String(value))

/** Says when "at risk" can never show because the limits are the wrong way round. */
export function conflictTexts(thresholds: StateThresholds): string[] {
  return thresholdConflicts(thresholds).map((kind) => t(kind === 'lag' ? 'plan.conflictLag' : 'plan.conflictDays'))
}

export interface ThresholdFieldsOpts {
  plugin: PMPlugin
  /** What is set at this level. */
  own: Partial<StateThresholds>
  /** The projects the level inherits from, root-most first. */
  above: ProjectRef[]
  onChange: (key: keyof StateThresholds, value: Limit | undefined) => void
  /** An icon beside each label, as in the task form. */
  icon?: string
}

/** One row per limit: what is set here, or what applies and which level it comes from. */
export function renderThresholdFields(container: HTMLElement, opts: ThresholdFieldsOpts): void {
  const { settings } = opts.plugin
  const inherited = resolveThresholds(
    settings,
    opts.above.map((ref) => ref.config)
  )
  for (const key of STATE_THRESHOLDS) {
    const line = renderPropRow(
      container,
      thresholdLabel(key),
      () => {
        const cell = createDiv('pm-prop-value')
        const own = opts.own[key]
        const source = [...opts.above].reverse().find((ref) => ref.config?.[key] !== undefined)
        renderRuleInput<Limit>({
          container: cell,
          value: own,
          inherited: t('progress.inherited', {
            value: limitText(inherited[key]),
            source: source?.title ?? t('projectEdit.vaultSettings')
          }),
          rule: { format: limitText, parse: (text) => parseLimit(key, text), hint: limitHint(key) },
          onChange: (value) => opts.onChange(key, value)
        })
        const row = cell.querySelector<HTMLElement>('.pm-rule-input')
        if (row && isDays(key) && (own ?? inherited[key]) !== false) {
          new IconButton(row)
            .setIcon('circle-off')
            .setTooltip(t('plan.thresholdTurnOff'))
            .onClick(() => opts.onChange(key, false))
        }
        if (own !== undefined) row?.createSpan({ cls: 'pm-overview-muted', text: t('plan.setHere') })
        return cell
      },
      opts.icon
    )
    line.addClass('pm-prop-row--limit')
  }
  for (const text of conflictTexts(resolveThresholds(inherited, [opts.own]))) {
    container.createDiv({ cls: 'pm-plan-warning', text })
  }
}
