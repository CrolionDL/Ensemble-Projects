import { describe, expect, it } from 'vitest'
import { moveBoundary, readShares, setShare, shareWeights, toPercents } from './Shares'

describe('shareWeights', () => {
  it('splits evenly until something is set', () => {
    expect(shareWeights(['a', 'b'], undefined)).toEqual([1, 1])
    expect(shareWeights(['a', 'b'], { gone: 40 })).toEqual([1, 1])
    expect(shareWeights(['a', 'b'], { a: 0, b: 0 })).toEqual([1, 1])
  })

  it('gives a part added later the average, and forgets one that left', () => {
    expect(shareWeights(['a', 'b', 'new'], { a: 60, b: 20, gone: 20 })).toEqual([60, 20, 40])
  })

  it('keeps a part set to 0 out', () => {
    expect(shareWeights(['a', 'b'], { a: 100, b: 0 })).toEqual([100, 0])
  })
})

describe('toPercents', () => {
  it('always adds up to 100', () => {
    expect(toPercents([1, 1, 1])).toEqual([34, 33, 33])
    expect(toPercents([3, 1, 1, 1])).toEqual([50, 17, 17, 16])
    expect(toPercents([0, 0])).toEqual([50, 50])
    expect(toPercents([])).toEqual([])
  })
})

describe('moveBoundary', () => {
  it('trades between two neighbours and stops at 0', () => {
    expect(moveBoundary([25, 25, 50], 0, 10)).toEqual([35, 15, 50])
    expect(moveBoundary([25, 25, 50], 0, 99)).toEqual([50, 0, 50])
    expect(moveBoundary([25, 25, 50], 1, -99)).toEqual([25, 0, 75])
  })
})

describe('setShare', () => {
  it('scales the others and still adds up to 100', () => {
    expect(setShare([25, 25, 50], 0, 40)).toEqual([40, 20, 40])
    expect(setShare([25, 25, 50], 2, 0)).toEqual([50, 50, 0])
    expect(setShare([100, 0, 0], 0, 50)).toEqual([50, 25, 25])
    expect(setShare([25, 75], 0, 140)).toEqual([100, 0])
  })
})

it('reads only usable shares from a note', () => {
  expect(readShares({ a: 60, b: -1, c: 'x' })).toEqual({ a: 60 })
  expect(readShares([1, 2])).toBeUndefined()
  expect(readShares({})).toBeUndefined()
})
