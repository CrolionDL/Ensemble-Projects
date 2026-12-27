import type PMPlugin from '#main'

/** What Obsidian's own tooltips are kept off in `widgets.css`, and these stand in for. */
const OURS = ':is([class^="pm-"], [class*=" pm-"]):not(body)'
const DELAY = 400
/** Moving on to the next element this soon after one was explained shows its tooltip at once. */
const WARM = 300
const GAP = 6
const EDGE = 8

/**
 * The plugin's own tooltips, in the theme's colors: anything with an `aria-label` in its views,
 * panels and dialogs, in the chart's SVG as much as in the page, by pointer or by keyboard.
 */
export function installTooltips(plugin: PMPlugin): void {
  attach(plugin, activeDocument)
  plugin.registerEvent(plugin.app.workspace.on('window-open', (_, win) => attach(plugin, win.document)))
}

function attach(plugin: PMPlugin, doc: Document): void {
  const win = doc.defaultView
  if (!win) return
  let anchor: Element | null = null
  let tip: HTMLElement | null = null
  let timer = 0
  let hiddenAt = -Infinity

  const hide = (): void => {
    win.clearTimeout(timer)
    anchor = null
    if (!tip) return
    tip.remove()
    tip = null
    hiddenAt = Date.now()
  }
  const show = (pointerX?: number): void => {
    const text = anchor?.getAttribute('aria-label')
    if (!anchor?.isConnected || !text) return hide()
    tip = doc.body.createDiv({ cls: 'pm-tooltip', text, attr: { role: 'tooltip' } })
    place(tip, anchor, win, pointerX)
  }
  const over = (e: MouseEvent): void => {
    const next = labelled(e.target)
    if (next === anchor) return
    hide()
    // A pressed button is dragging something.
    if (!next || e.buttons) return
    anchor = next
    // A bar can be wider than the window, so its tooltip goes where the pointer is.
    const x = next.instanceOf(SVGElement) ? e.clientX : undefined
    timer = win.setTimeout(() => show(x), Date.now() - hiddenAt < WARM ? 0 : DELAY)
  }

  plugin.registerDomEvent(doc, 'mouseover', over)
  plugin.registerDomEvent(doc.documentElement, 'mouseleave', hide)
  plugin.registerDomEvent(doc, 'focusin', (e) => {
    const next = labelled(e.target)
    if (!next || next === anchor || !next.matches(':focus-visible')) return
    hide()
    anchor = next
    show()
  })
  plugin.registerDomEvent(doc, 'focusout', hide)
  for (const type of ['mousedown', 'keydown', 'scroll', 'wheel'] as const) {
    plugin.registerDomEvent(doc, type, hide, { capture: true, passive: true })
  }
  plugin.register(hide)
}

/** The nearest element with something to say, when it is one of ours. */
function labelled(target: EventTarget | null): Element | null {
  const el = (target as Node | null)?.instanceOf(Element) ? (target as Element).closest('[aria-label]') : null
  return el?.closest(OURS) ? el : null
}

/** Under the element, or over it where there is no room, and always inside the window. */
function place(tip: HTMLElement, anchor: Element, win: Window, pointerX?: number): void {
  const box = anchor.getBoundingClientRect()
  const { width, height } = tip.getBoundingClientRect()
  const middle = pointerX ?? box.left + box.width / 2
  const left = Math.max(EDGE, Math.min(middle - width / 2, win.innerWidth - width - EDGE))
  const below = box.bottom + GAP
  const top = below + height + EDGE <= win.innerHeight ? below : Math.max(EDGE, box.top - GAP - height)
  tip.setCssStyles({ left: `${left}px`, top: `${top}px` })
}

/** Turns the titles the browser would show itself, always in its own style, into labels for these tooltips. */
export function adoptSvgTitles(svg: SVGSVGElement): void {
  for (const title of Array.from(svg.querySelectorAll('title'))) {
    const el = title.parentElement ?? title.parentNode
    if (!(el as Node | null)?.instanceOf(SVGElement)) continue
    ;(el as SVGElement).setAttribute('role', 'img')
    ;(el as SVGElement).setAttribute('aria-label', title.textContent ?? '')
    title.remove()
  }
}
