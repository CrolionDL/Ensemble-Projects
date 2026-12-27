import type PMPlugin from '#main'
import {
  type ProgressContext,
  type ProgressMode,
  type ProgressRollup,
  type ProgressRules,
  type ProgressScale,
  type ProgressTask,
  formatScale,
  parseScale,
  progressSource,
  readCeiling,
  readCheckEvery,
  readWeight,
  t,
  tn
} from '@dotpm/core'
import { IconButton } from '@dotpm/ui'

export const rollupLabels = (): Record<ProgressRollup, string> => ({
  weight: t('progress.rollupWeight'),
  duration: t('progress.rollupDuration'),
  average: t('progress.rollupAverage')
})

export const modeLabels = (): Record<ProgressMode, string> => ({
  manual: t('progress.modeManual'),
  'by-date': t('progress.modeByDate')
})

/** "Every 7 days", or that nothing is asked. */
export const checkText = (days: number): string =>
  days > 0 ? tn('progress.checkEvery', days) : t('progress.checkNever')

/** Why a task's progress can't be typed in, undefined when it can. */
export function progressFixedReason(task: ProgressTask, ctx: ProgressContext): string | undefined {
  const source = progressSource(task, ctx)
  if (source === 'own') return undefined
  if (source === 'copies') return t('progress.fromCopies')
  if (source === 'by-date') return t('progress.fromDates')
  return t(source === 'done' ? 'progress.fromStatus' : 'progress.fromSubtasks')
}

const parseNumber = (text: string): number => (text.trim() === '' ? NaN : Number(text.replace(/%$/, '')))

/** How each rule is typed and read back. `parse` answers undefined for text that means nothing. */
export const RULE_TEXT = {
  weight: { format: String, parse: (text: string) => readWeight(parseNumber(text)), hint: 'progress.weightInvalid' },
  scale: { format: formatScale, parse: parseScale, hint: 'progress.scaleInvalid' },
  ceiling: { format: String, parse: (text: string) => readCeiling(parseNumber(text)), hint: 'progress.ceilingInvalid' },
  check: { format: String, parse: (text: string) => readCheckEvery(parseNumber(text)), hint: 'progress.checkInvalid' }
} as const

/** Whose value a project gets for a rule: the nearest ancestor setting it, or the vault settings. */
export function ruleSource(
  plugin: PMPlugin,
  projectPath: string,
  key: keyof ProgressRules,
  includeSelf: boolean
): string {
  const { index } = plugin
  const self = includeSelf ? index.projectRef(projectPath) : null
  const chain = [...index.ancestorRefs(projectPath), ...(self ? [self] : [])]
  return chain.reverse().find((ref) => ref.config?.[key] !== undefined)?.title ?? t('projectEdit.vaultSettings')
}

export interface RuleInputOpts<T extends number | false | ProgressScale> {
  container: HTMLElement
  /** The value set here. Undefined inherits. */
  value: T | undefined
  /** What applies while nothing is set here, and where it comes from. */
  inherited: string
  rule: { format: (value: T) => string; parse: (text: string) => T | undefined; hint: Parameters<typeof t>[0] }
  onChange: (value: T | undefined) => void
}

/** A text field for one rule. Emptying it, or its reset button, goes back to inheriting. */
export function renderRuleInput<T extends number | false | ProgressScale>(opts: RuleInputOpts<T>): void {
  const { rule } = opts
  const wrap = opts.container.createDiv('pm-rule-input')
  const input = wrap.createEl('input', { type: 'text', cls: 'pm-input' })
  input.value = opts.value === undefined ? '' : rule.format(opts.value)
  input.placeholder = opts.inherited
  const error = opts.container.createDiv({ cls: 'pm-rule-error' })
  input.addEventListener('change', () => {
    const text = input.value.trim()
    const parsed = text ? rule.parse(text) : undefined
    if (text && parsed === undefined) {
      error.setText(t(rule.hint))
      return
    }
    error.empty()
    opts.onChange(parsed)
  })
  if (opts.value !== undefined) {
    new IconButton(wrap)
      .setIcon('rotate-ccw')
      .setTooltip(t('progress.reset', { value: opts.inherited }))
      .onClick(() => opts.onChange(undefined))
  }
}
