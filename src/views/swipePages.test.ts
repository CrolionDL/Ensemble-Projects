// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { beforeEach, expect, it, vi } from 'vitest'
import { pageBySwipe } from './swipePages'

let root: HTMLElement
let time = 0
const onPage = vi.fn<(by: 1 | -1, across: boolean) => void>()

/** One wheel event `after` ms from the last. */
function wheel(deltas: { x?: number; y?: number }, after = 16, target: HTMLElement = root): void {
  time += after
  const event = new WheelEvent('wheel', {
    deltaX: deltas.x ?? 0,
    deltaY: deltas.y ?? 0,
    bubbles: true,
    cancelable: true
  })
  Object.defineProperty(event, 'timeStamp', { value: time })
  target.dispatchEvent(event)
}

beforeEach(() => {
  document.body.empty()
  onPage.mockClear()
  root = document.body.createDiv()
  pageBySwipe(root, onPage)
})

it('turns one page a swipe, whatever way it goes and however long it glides', () => {
  for (let i = 0; i < 40; i++) wheel({ x: 30 })
  expect(onPage.mock.calls).toEqual([[1, true]])
  wheel({ y: -100 }, 400)
  expect(onPage).toHaveBeenLastCalledWith(-1, false)
  expect(onPage).toHaveBeenCalledTimes(2)
})

it('takes a new push while the last one still glides', () => {
  wheel({ x: 60 })
  for (let i = 0; i < 30; i++) wheel({ x: 5 })
  wheel({ x: 60 })
  expect(onPage).toHaveBeenCalledTimes(2)
})

it('leaves a gesture to what scrolls under it until that is at its end', () => {
  const list = root.createDiv()
  const scrolls = { 'overflow-y': 'auto' }
  list.setCssProps(scrolls)
  Object.defineProperties(list, { scrollHeight: { value: 300 }, clientHeight: { value: 100 } })
  wheel({ y: 100 }, 400, list)
  list.scrollTop = 200
  wheel({ y: 100 }, 16, list)
  expect(onPage).not.toHaveBeenCalled()
  wheel({ y: 100 }, 400, list)
  expect(onPage).toHaveBeenCalledExactlyOnceWith(1, false)
})
