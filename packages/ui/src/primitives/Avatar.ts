import { setTooltip } from '#platform'
import { displayName, stringToColor } from '@dotpm/core'
import { makeActivatable } from '#dom'

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const raw = parts.length >= 2 ? parts[0][0] + parts[1][0] : name.slice(0, 2)
  return raw.toUpperCase()
}

/** One person: a pill in their color with their initials, or with their whole name. */
export class Avatar {
  el: HTMLSpanElement
  private color: string | undefined
  private full = false

  constructor(parentEl: HTMLElement) {
    this.el = parentEl.createSpan({ cls: 'pm-avatar' })
  }

  /** Shows the whole name. Goes before `setName`. */
  setFull(): this {
    this.full = true
    this.el.addClass('pm-avatar--full')
    return this
  }

  setName(name: string): this {
    const display = displayName(name)
    this.el.setText(this.full ? display : initialsFor(display))
    this.el.setCssProps({ '--pm-avatar-color': this.color ?? stringToColor(display) })
    setTooltip(this.el, display)
    return this
  }

  /** Replaces the color derived from the name; `undefined` keeps it. */
  setColor(color: string | undefined): this {
    if (!color) return this
    this.color = color
    this.el.setCssProps({ '--pm-avatar-color': color })
    return this
  }

  setSize(size: 'md' | 'sm'): this {
    this.el.toggleClass('pm-avatar--sm', size === 'sm')
    return this
  }

  setUnresolved(unresolved: boolean): this {
    this.el.toggleClass('pm-avatar--unresolved', unresolved)
    return this
  }

  onClick(handler: () => void): this {
    this.el.addClass('pm-avatar--link')
    makeActivatable(this.el, handler)
    return this
  }
}
