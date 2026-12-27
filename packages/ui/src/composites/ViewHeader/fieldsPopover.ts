import { ChipButton } from '#primitives/ChipButton'
import { Popover } from '#primitives/Popover'
import { SegmentedControl } from '#primitives/SegmentedControl'
import {
  FIELD_MODES,
  type FieldCatalog,
  type FieldList,
  type ViewFields,
  type FieldMode,
  arrangedFields,
  columnWidth,
  isLockedField,
  setFields,
  shownFields,
  t,
  tidyFields,
  viewFieldLabel
} from '@dotpm/core'
import { renderVisibilityList } from '../visibilityList'

export interface FieldsPopoverProps {
  /** The tab it opens on. */
  mode: FieldMode
  /** Leaves the tabs out. */
  only?: boolean
  /** Edited in place. */
  fields: ViewFields
  catalog: FieldCatalog
  onChange: () => void
}

/**
 * Which fields each presentation shows and in what order, one tab per presentation
 * unless told to keep to `mode`. A table's columns have widths too.
 */
export function renderFieldsPanel(parent: HTMLElement, props: FieldsPopoverProps): void {
  const root = parent.createDiv('pm-fields-pop')
  const { fields, catalog } = props
  let mode = props.mode

  if (!props.only) {
    new SegmentedControl<FieldMode>(root, {
      options: FIELD_MODES.map((id) => ({ id, label: t(`views.${id}`) })),
      active: mode,
      onChange: (next) => {
        mode = next
        render()
      }
    }).el.addClass('pm-fields-tabs')
  }
  const body = root.createDiv('pm-fields-body')

  /** The list to edit, starting from what the mode shows now. */
  const list = (): FieldList => (fields[mode] ??= { visible: shownFields(fields, mode, catalog) })

  const changed = (): void => {
    tidyFields(fields, catalog)
    render()
    props.onChange()
  }

  const label = (id: string): string => viewFieldLabel(id, catalog.customFields)
  const arrange = (order: string[], isVisible: (id: string) => boolean): void => {
    setFields(fields, mode, catalog, order, isVisible)
    changed()
  }

  const render = (): void => {
    body.empty()
    const shown = shownFields(fields, mode, catalog)
    const all = arrangedFields(fields, mode, catalog)
    const isTable = mode === 'table'
    renderVisibilityList(body, {
      rows: all.map((id) => ({
        id,
        label: label(id),
        hidden: !shown.includes(id),
        locked: isLockedField(mode, id),
        detail: isTable && shown.includes(id) ? String(columnWidth(fields, id) ?? t('header.widthFill')) : undefined
      })),
      showLabel: t('header.showField'),
      hideLabel: t('header.hideField'),
      lockedLabel: t('header.lockedField'),
      onToggle: (id) => arrange(all, (field) => (field === id ? !shown.includes(id) : shown.includes(field))),
      onReorder: (ids) =>
        arrange([...all.filter((id) => isLockedField(mode, id)), ...ids], (field) => shown.includes(field)),
      onDetailEdit: isTable
        ? (id, width) => {
            const own = list()
            own.widths = { ...own.widths, [id]: width }
            changed()
          }
        : undefined
    })

    const foot = body.createDiv('pm-fields-foot pm-pop-section')
    if (isTable) {
      new ChipButton(foot)
        .setVariant('flat')
        .setLabel(t('header.resetWidths'))
        .setDisabled(!fields.table?.widths)
        .onClick(() => {
          delete list().widths
          changed()
        })
    }
    new ChipButton(foot)
      .setVariant('flat')
      .setLabel(t('header.hideAll'))
      .setDisabled(shown.every((id) => isLockedField(mode, id)))
      .onClick(() => {
        arrange(all, (id) => isLockedField(mode, id))
      })
  }

  render()
}

/** The fields panel in a popover under `anchor`. */
export const openFieldsPopover = (anchor: HTMLElement, props: FieldsPopoverProps): Popover =>
  Popover.show({ anchor, width: 360 }, (el) => renderFieldsPanel(el, props))
