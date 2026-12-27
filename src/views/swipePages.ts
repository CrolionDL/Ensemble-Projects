/** Wheel events further apart than this, in ms, are gestures of their own. */
const GAP = 160
/** How far a gesture goes, in px, before it turns the page. */
const DISTANCE = 50
/** From here on, in ms, a push harder than the glide of the last one counts as the next swipe. */
const SETTLED = 350

/** Whether something between `target` and `root` still scrolls the way the wheel turns. */
function scrolls(target: EventTarget | null, root: HTMLElement, x: number, y: number): boolean {
  for (let el = target as HTMLElement | null; el && el !== root; el = el.parentElement) {
    const [at, room] = x
      ? [el.scrollLeft, el.scrollWidth - el.clientWidth]
      : [el.scrollTop, el.scrollHeight - el.clientHeight]
    if (room <= 1) continue
    const overflow = getComputedStyle(el)[x ? 'overflowX' : 'overflowY']
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    if ((x || y) > 0 ? at < room - 1 : at > 1) return true
  }
  return false
}

/**
 * Turns the page with a swipe, one page each: on to the left or up, back to the right or
 * down. A gesture that starts by scrolling something only scrolls. `across` tells a sideways
 * swipe from one up or down. Answers how to stop.
 */
export function pageBySwipe(root: HTMLElement, onPage: (by: 1 | -1, across: boolean) => void): () => void {
  let last = -Infinity
  let turned = 0
  let gone = 0
  let strength = 0
  let state: 'open' | 'done' | 'scrolling' = 'open'
  const onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey || e.metaKey) return
    const across = Math.abs(e.deltaX) > Math.abs(e.deltaY)
    // A mouse wheel may count in lines rather than pixels.
    const delta = (across ? e.deltaX : e.deltaY) * (e.deltaMode ? 30 : 1)
    if (!delta) return
    const size = Math.abs(delta)
    const again = state === 'done' && e.timeStamp - turned > SETTLED && size > strength * 1.6 && size > 12
    if (e.timeStamp - last > GAP || again) {
      gone = 0
      state = scrolls(e.target, root, across ? delta : 0, across ? 0 : delta) ? 'scrolling' : 'open'
    }
    last = e.timeStamp
    strength = size
    if (state === 'scrolling') return
    e.preventDefault()
    if (state === 'done') return
    gone += delta
    if (Math.abs(gone) < DISTANCE) return
    state = 'done'
    turned = e.timeStamp
    onPage(gone > 0 ? 1 : -1, across)
  }
  root.addEventListener('wheel', onWheel, { passive: false })
  return () => root.removeEventListener('wheel', onWheel)
}
