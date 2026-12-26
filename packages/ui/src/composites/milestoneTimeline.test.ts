import { describe, expect, it } from 'vitest'
import { placeLabels, roomPerName } from './milestoneTimeline'

describe('placeLabels', () => {
  const xs = (dots: number[], above: boolean): number[] =>
    placeLabels(dots, 800, 100)
      .filter((spot) => spot.above === above)
      .map((spot) => spot.x)

  it('leaves names with room under their own dots', () => {
    expect(placeLabels([100, 300, 500], 800, 100)).toEqual([
      { above: false, x: 100 },
      { above: false, x: 300 },
      { above: false, x: 500 }
    ])
  })

  it('takes turns under and over the track for close dates, moving both ways to make room', () => {
    expect(xs([400, 410, 420, 430], false)).toEqual([360, 460])
    expect(xs([400, 410, 420, 430], true)).toEqual([370, 470])
  })

  it('keeps names at the ends on the track', () => {
    expect(xs([0, 10, 780, 800], false)).toEqual([50, 750])
    expect(xs([0, 10, 20, 30], false)).toEqual([50, 150])
    expect(xs([770, 780, 790, 800], true)).toEqual([650, 750])
  })

  it('keeps every name clear of the line for today, past ones before it and coming ones after', () => {
    const dots = [380, 390, 410, 420, 430]
    const spots = placeLabels(dots, 800, 100, 400)
    spots.forEach((spot, i) => {
      if (dots[i] < 400) expect(spot.x).toBeLessThanOrEqual(350)
      else expect(spot.x).toBeGreaterThanOrEqual(450)
    })
  })

  it('moves names across that line only when their own side is full', () => {
    const spots = placeLabels([10, 20, 30, 40, 50, 60], 800, 100, 120)
    for (const { x } of spots) expect(Math.abs(x - 120)).toBeGreaterThanOrEqual(50)
    expect(spots.filter((spot) => spot.x < 120)).toHaveLength(2)
  })

  it('never lets two on a side run into each other', () => {
    const spots = placeLabels([5, 6, 7, 300, 301, 302, 303, 304, 305, 306, 790, 795], 800, 100)
    for (const above of [true, false]) {
      const side = spots.filter((spot) => spot.above === above).map((spot) => spot.x)
      side.slice(1).forEach((x, i) => expect(x - side[i]).toBeGreaterThanOrEqual(100 - 1e-6))
    }
  })
})

describe('roomPerName', () => {
  it('is what lets every name stay on its own side of today', () => {
    const dots = [6, 31, 40, 41, 43, 44, 72, 79, 94]
    const width = 900
    const size = roomPerName(dots, 35) * width
    const spots = placeLabels(
      dots.map((pos) => (pos / 100) * width),
      width,
      size,
      0.35 * width
    )
    spots.forEach((spot, i) => expect(spot.x < 0.35 * width).toBe(dots[i] < 35))
  })
})
