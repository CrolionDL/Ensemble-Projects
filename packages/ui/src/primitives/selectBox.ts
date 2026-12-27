import { setIcon } from '#platform'
import { Popover } from './Popover'

const DRESSED = 'pm-select-native'

/**
 * Puts the plugin's own button and list in front of a `<select>`, whose list is otherwise
 * drawn by the system. The select stays, hidden, as what holds the value and says it changed,
 * so whoever made it, Obsidian included, needn't know.
 */
export function dressSelect(select: HTMLSelectElement): void {
  // Obsidian puts a second, hidden one beside its own to measure the width by.
  if (select.hasClass(DRESSED) || select.getAttribute('aria-hidden') === 'true') return
  select.addClass(DRESSED)
  select.tabIndex = -1
  const button = createEl('button', { cls: 'pm-select-box', attr: { type: 'button', 'aria-haspopup': 'listbox' } })
  const label = select.getAttribute('aria-label')
  const text = button.createSpan('pm-select-box-label')
  setIcon(button.createSpan('pm-select-box-chevron'), 'chevron-down')
  select.after(button)

  const show = (): void => {
    const chosen = select.selectedOptions.item(0)?.text ?? ''
    text.setText(chosen)
    if (label) button.setAttribute('aria-label', `${label}: ${chosen}`)
    button.disabled = select.disabled
  }
  show()
  select.addEventListener('change', show)
  // Options added later, or the control turned off with another setting.
  new MutationObserver(show).observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] })

  let pop: Popover | null = null
  button.addEventListener('click', (event) => {
    event.preventDefault()
    if (pop?.isOpen) {
      pop.close()
      return
    }
    show()
    pop = Popover.show(
      { anchor: button, width: button.offsetWidth, onClose: () => (pop = null) },
      (contentEl, close) => {
        const list = contentEl.createDiv({ cls: 'pm-pop-list', attr: { role: 'listbox' } })
        for (const option of Array.from(select.options)) {
          const item = list.createEl('button', { cls: 'pm-pop-item', attr: { type: 'button', role: 'option' } })
          item.setAttribute('aria-selected', String(option.selected))
          item.disabled = option.disabled
          item.createSpan({ cls: 'pm-pop-item-label', text: option.text })
          const check = item.createSpan('pm-pop-check')
          setIcon(check, 'check')
          check.toggleClass('pm-pop-check--hidden', !option.selected)
          item.addEventListener('click', () => {
            close()
            if (option.selected) return
            select.value = option.value
            select.dispatchEvent(new Event('change', { bubbles: true }))
          })
        }
        list.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          const items = Array.from(list.querySelectorAll<HTMLButtonElement>('.pm-pop-item:not(:disabled)'))
          const at = items.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)
          items.at(at % items.length)?.focus()
        })
      }
    )
    pop.contentEl.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  })
}

/** Dresses every select in an element, and those that turn up in it later. */
export function dressSelects(parent: HTMLElement): void {
  const dress = (): void => parent.querySelectorAll('select').forEach((select) => dressSelect(select))
  dress()
  new MutationObserver(dress).observe(parent, { childList: true, subtree: true })
}
