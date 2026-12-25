import { describe, expect, it } from 'vitest'
import { toPercents } from './Shares'
import { evenWeight, moveWeight, setWeight } from './TaskWeights'

describe('moveWeight', () => {
  it('trades between two neighbours and keeps the total', () => {
    expect(moveWeight([1, 1, 2], 0, 10)).toEqual([1.4, 0.6, 2])
    expect(moveWeight([1, 1, 2], 1, -10)).toEqual([1, 0.6, 2.4])
  })

  it('never pushes a task out of the total', () => {
    expect(moveWeight([1, 1, 2], 0, 99)).toEqual([1.96, 0.04, 2])
    expect(moveWeight([1, 1, 2], 0, -99)).toEqual([0.04, 1.96, 2])
    expect(moveWeight([0.001, 1, 9], 0, -5)).toEqual([0.001, 1, 9])
  })
})

describe('setWeight', () => {
  it('changes one weight and leaves the others as they are', () => {
    expect(setWeight([1, 1, 2], 0, 25)).toEqual([1, 1, 2])
    expect(setWeight([1, 1, 2], 2, 80)).toEqual([1, 1, 8])
  })

  it('gives the percentage asked for', () => {
    for (const percent of [1, 7, 33, 50, 99]) {
      expect(toPercents(setWeight([3, 1, 1.5, 2], 1, percent))[1]).toBe(percent)
    }
  })

  it('stops short of nothing and of everything', () => {
    expect(toPercents(setWeight([1, 1], 0, 0))).toEqual([1, 99])
    expect(toPercents(setWeight([1, 1], 0, 100))).toEqual([99, 1])
  })
})

it('evens out by going back to the default where the default counts', () => {
  expect(evenWeight({ type: 'task' }, 2)).toBeUndefined()
  expect(evenWeight({ type: 'milestone' }, 2)).toBe(2)
  expect(evenWeight({ type: 'task' }, 0)).toBe(1)
})
