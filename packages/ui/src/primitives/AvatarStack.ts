import { displayName } from '@dotpm/core'
import { Avatar } from './Avatar'

/** The space in and after the pill of a name, in px at 100%. */
const AROUND_NAME = 22

const measure = new WeakMap<Element, () => () => void>()
let observer: ResizeObserver | null = null

/** One observer for all, as a table has a stack in every row. It reads every width before it changes any. */
function watch(el: HTMLElement, fit: () => () => void): void {
  if (typeof ResizeObserver === 'undefined') return
  observer ??= new ResizeObserver((entries) => {
    const changes = entries.flatMap(({ target }) => {
      if (target.isConnected) return measure.get(target)?.() ?? []
      observer?.unobserve(target)
      return []
    })
    for (const change of changes) change()
  })
  measure.set(el, fit)
  observer.observe(el)
}

export interface AvatarPerson {
  name: string
  /** A link that points at no note; rendered muted, as Obsidian renders one. */
  unresolved?: boolean
  /** A color the person chose; the name decides it otherwise. */
  color?: string
  onClick?: () => void
}

/** People side by side, a pill each: with their names where all of them fit, else with initials. */
export class AvatarStack {
  el: HTMLElement
  private people: AvatarPerson[] = []
  private max = 3
  private size: 'md' | 'sm' = 'md'

  constructor(parentEl: HTMLElement) {
    this.el = parentEl.createDiv('pm-avatar-stack')
    watch(this.el, () => this.fit())
  }

  setNames(names: string[]): this {
    return this.setPeople(names.map((name) => ({ name })))
  }

  setPeople(people: AvatarPerson[]): this {
    this.people = people
    this.render()
    return this
  }

  setMax(max: number): this {
    this.max = max
    this.render()
    return this
  }

  setSize(size: 'md' | 'sm'): this {
    this.size = size
    this.render()
    return this
  }

  private fit(): () => void {
    const { el } = this
    const scale = parseFloat(getComputedStyle(el).getPropertyValue('--pm-scale')) || 1
    const names = el.findAll('.pm-person-name')
    const more = el.querySelector('.pm-avatar--more') ? 30 : 0
    const need = names.reduce((sum, name) => sum + name.offsetWidth + AROUND_NAME * scale, more * scale)
    const fits = names.length > 0 && need <= el.clientWidth
    return () => el.toggleClass('pm-avatar-stack--names', fits)
  }

  private render(): void {
    this.el.empty()
    const visible = this.people.slice(0, this.max)
    for (const person of visible) {
      const avatar = new Avatar(this.el).setColor(person.color).setName(person.name).setSize(this.size)
      const initials = avatar.el.textContent ?? ''
      avatar.el.empty()
      avatar.el.createSpan({ cls: 'pm-person-initials', text: initials, attr: { 'aria-hidden': 'true' } })
      if (person.unresolved) avatar.setUnresolved(true)
      if (person.onClick) avatar.onClick(person.onClick)
      avatar.el.createSpan({ cls: 'pm-person-name', text: displayName(person.name) })
    }
    const overflow = this.people.length - visible.length
    this.el.setCssProps({ '--pm-people': String(visible.length + (overflow > 0 ? 1 : 0)) })
    if (overflow > 0) {
      const more = this.el.createSpan({ cls: 'pm-avatar pm-avatar--more' })
      more.setText(`+${overflow}`)
      if (this.size === 'sm') more.addClass('pm-avatar--sm')
    }
  }
}
