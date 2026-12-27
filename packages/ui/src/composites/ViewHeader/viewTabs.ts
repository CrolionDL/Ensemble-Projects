import { setIcon } from '#platform'

export interface ViewTab<T extends string> {
  id: T
  icon: string
  label: string
}

export interface ViewTabsProps<T extends string> {
  /** Names the row for a screen reader. */
  label: string
  tabs: ViewTab<T>[]
  active: T
  /** `newTab` is set when the reader held the modifier key. */
  onOpen: (id: T, newTab: boolean) => void
}

/** The ways of looking at one thing, side by side. The arrow keys move between them. */
export function renderViewTabs<T extends string>(parent: HTMLElement, props: ViewTabsProps<T>): HTMLElement {
  const row = parent.createDiv({ cls: 'pm-tabs', attr: { role: 'tablist', 'aria-label': props.label } })
  const buttons = props.tabs.map(({ id, icon, label }) => {
    const on = id === props.active
    const tab = row.createEl('button', {
      cls: 'pm-tab',
      attr: { type: 'button', role: 'tab', 'aria-selected': String(on), tabindex: on ? '0' : '-1', 'data-tab': id }
    })
    setIcon(tab.createSpan('pm-tab-icon'), icon)
    tab.createSpan({ cls: 'pm-tab-label', text: label })
    tab.addEventListener('click', (event) => {
      const newTab = event.ctrlKey || event.metaKey
      if (!on || newTab) props.onOpen(id, newTab)
    })
    return tab
  })
  row.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const at = buttons.indexOf(event.target as HTMLButtonElement)
    if (!step || at === -1) return
    event.preventDefault()
    buttons[(at + step + buttons.length) % buttons.length].focus()
  })
  return row
}
