import type { TaskType } from '../types'

/**
 * Sharing progress out between sibling tasks. Unlike a parent project's split, each task
 * keeps a relative weight in its own note, so an edit has to touch as few of them as it can.
 * No edit here reaches 0: that would take the task out of the progress altogether.
 */

const MIN_PERCENT = 1

/** Keeps stored weights short: finer than a hundredth of a percent of the whole makes no difference. */
function round(weight: number, total: number): number {
  return Number(weight.toFixed(Math.max(0, Math.min(12, 3 - Math.floor(Math.log10(total))))))
}

/** Moves the boundary after task `index` by `delta` percent of the whole; only its two neighbours change. */
export function moveWeight(weights: number[], index: number, delta: number): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const pair = weights[index] + weights[index + 1]
  // A task already under the minimum stays where it is rather than jumping up to it.
  const least = Math.min((total * MIN_PERCENT) / 100, weights[index], weights[index + 1])
  const moved = weights[index] + (Math.round(delta) * total) / 100
  const left = round(Math.max(least, Math.min(pair - least, moved)), total)
  if (left <= 0 || left >= pair) return weights
  return weights.map((weight, i) => (i === index ? left : i === index + 1 ? round(pair - left, total) : weight))
}

/** Gives one task `percent` of the whole by changing its own weight only. */
export function setWeight(weights: number[], index: number, percent: number): number[] {
  const others = weights.reduce((sum, weight, i) => (i === index ? sum : sum + weight), 0)
  if (others <= 0) return weights
  const share = Math.max(MIN_PERCENT, Math.min(100 - MIN_PERCENT, percent)) / 100
  const next = (others * share) / (1 - share)
  return weights.map((weight, i) => (i === index ? round(next, others + next) : weight))
}

/**
 * What a task stores to weigh the same as its siblings: nothing, so it follows the default,
 * unless the default would leave it out.
 */
export function evenWeight(task: { type: TaskType }, defaultTaskWeight: number): number | undefined {
  if (defaultTaskWeight === 0) return 1
  return task.type === 'milestone' ? defaultTaskWeight : undefined
}
