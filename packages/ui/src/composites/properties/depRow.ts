import { t } from '@dotpm/core'
import { setIcon, setTooltip } from '#platform'
import { AvatarStack, type AvatarPerson } from '#primitives/AvatarStack'
import { IconButton } from '#primitives/IconButton'
import { renderNoteLink } from '../noteLink'

/** The note a row's task lives in, and what activating the row leads to. */
export interface DepLink {
  path: string
  open: () => void
}

export interface DepRowProps {
  id: string
  title: string
  link?: DepLink | null
  tooltip?: string
  /** Who has it, right after its title. */
  people?: AvatarPerson[]
  onRemove?: () => void
  /** What removing does, where the row is no dependency. */
  removeLabel?: string
}

/**
 * One task in a dependency list: link icon, task id, title, and a remove button when the
 * list is editable. Backs both Depends on and Blocks, so the two read the same.
 */
export function renderDepRow(parent: HTMLElement, props: DepRowProps): HTMLElement {
  const row = parent.createDiv('pm-dep-row')
  setIcon(row.createSpan({ cls: 'pm-dep-icon' }), 'link-2')
  row.createSpan({ cls: 'pm-dep-id', text: props.id })
  const link = props.link
  if (!link) {
    row.createSpan({ cls: 'pm-dep-title', text: props.title })
  } else {
    renderNoteLink(row, { label: props.title, path: link.path, open: link.open, cls: 'pm-dep-title' })
  }
  if (props.people) {
    row.addClass('pm-dep-row--people')
    new AvatarStack(row).setPeople(props.people).setMax(4).setSize('sm')
  }
  if (props.tooltip) setTooltip(row, props.tooltip)
  if (props.onRemove) {
    new IconButton(row)
      .setIcon('x')
      .setTooltip(props.removeLabel ?? t('taskForm.removeDependency'))
      .onClick(props.onRemove)
  }
  return row
}
