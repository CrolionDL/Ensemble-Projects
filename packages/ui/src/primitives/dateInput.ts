/**
 * A date field. Browsers give the year six digits unless a maximum says four will do, and only
 * move on to the month once the year is full.
 */
export function createDateInput(parent: HTMLElement, cls: string): HTMLInputElement {
  return parent.createEl('input', { type: 'date', cls, attr: { max: '9999-12-31' } })
}
