/**
 * How a parent project's progress is split between its parts. A split is a list of whole
 * percents adding up to 100, one per part in display order.
 */

/** Part id to percent, as the parent project stores it. */
export type ProgressShares = Record<string, number>

export function readShares(raw: unknown): ProgressShares | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0
  )
  return entries.length ? Object.fromEntries(entries) : undefined
}

/**
 * The relative weight of each part. A part the split does not know, such as a sub-project
 * added since, weighs as much as the average of those it does, and without a split all
 * parts weigh the same.
 */
export function shareWeights(ids: string[], shares: ProgressShares | undefined): number[] {
  const known = ids.map((id) => shares?.[id]).filter((value) => value !== undefined)
  const sum = known.reduce((total, value) => total + value, 0)
  if (sum === 0) return ids.map(() => 1)
  return ids.map((id) => shares?.[id] ?? sum / known.length)
}

/** Whole percents in proportion to `weights`, adding up to exactly `total`. */
export function toPercents(weights: number[], total = 100): number[] {
  if (!weights.length) return []
  const sum = weights.reduce((acc, weight) => acc + weight, 0)
  const exact = weights.map((weight) => (sum > 0 ? (weight / sum) * total : total / weights.length))
  const out = exact.map(Math.floor)
  const left = total - out.reduce((acc, value) => acc + value, 0)
  const byRemainder = exact
    .map((value, i) => ({ i, rest: value - out[i] }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (const { i } of byRemainder.slice(0, left)) out[i]++
  return out
}

/** Moves the boundary after part `index` by `delta` percent; only its two neighbours change. */
export function moveBoundary(split: number[], index: number, delta: number): number[] {
  const step = Math.max(-split[index], Math.min(split[index + 1], Math.round(delta)))
  return split.map((value, i) => (i === index ? value + step : i === index + 1 ? value - step : value))
}

/** Sets one part, the others keeping their proportions within what is left. */
export function setShare(split: number[], index: number, value: number): number[] {
  if (split.length < 2) return split
  const next = Math.max(0, Math.min(100, Math.round(value)))
  const others = toPercents(
    split.filter((_, i) => i !== index),
    100 - next
  )
  others.splice(index, 0, next)
  return others
}
