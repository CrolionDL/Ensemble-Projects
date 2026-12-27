import { safeAsync } from '#dom'

export interface InlineEditOpts {
  container: HTMLElement
  display: HTMLElement
  inputType: 'text' | 'number'
  value: string
  /** Emptied, it goes back to what it was. */
  required?: boolean
  onSave: (newValue: string) => Promise<void>
}

export function makeInlineEdit(opts: InlineEditOpts): void {
  const { container, display, inputType, value, onSave } = opts
  const input = container.createEl('input', { type: inputType, cls: 'pm-inline-edit' })
  input.value = value
  display.replaceWith(input)
  input.focus()
  input.select()

  let saved = false
  const save = safeAsync(async () => {
    if (saved) return
    saved = true
    const newVal = input.value.trim()
    if (newVal !== value && (newVal || !opts.required)) {
      try {
        await onSave(newVal)
      } catch (err) {
        input.replaceWith(display)
        throw err
      }
    } else {
      input.replaceWith(display)
    }
  })

  const cancel = (): void => {
    if (saved) return
    saved = true
    input.replaceWith(display)
  }

  input.addEventListener('blur', save)
  input.addEventListener('keydown', (ev) => {
    // Both keys belong to an input method while it is composing.
    if (ev.isComposing) return
    if (ev.key === 'Enter') save()
    else if (ev.key === 'Escape') cancel()
  })
}
