export interface SubView {
  render(): void
  /** Re-render in place, keeping scroll and selection. Falls back to render(). */
  refresh?(): void
  destroy?(): void
}

/** One of a view's own controls, as the options slot, the Tune list and the More menu draw it. */
export interface ViewOption {
  id: string
  icon: string
  label: string
  /** The current value: the Tune list's faint state, and the chip's text when `chip` is `value`. */
  value?: string
  /** How the options slot draws it: icon and label, the value with a chevron, or the icon alone. */
  chip: 'label' | 'value' | 'icon'
  /** For a switch: whether it is on. */
  on?: boolean
  badge?: number
  run: (anchor: HTMLElement) => void
}
