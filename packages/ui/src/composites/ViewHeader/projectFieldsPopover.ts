import { ChipButton } from '#primitives/ChipButton'
import { Popover } from '#primitives/Popover'
import { DEFAULT_PROJECT_LIST_FIELDS, type ProjectListField, PROJECT_LIST_FIELDS, placeHidden, t } from '@dotpm/core'
import { renderVisibilityList } from '../visibilityList'

export interface ProjectFieldsProps {
  /** The columns shown after the title, in order. */
  shown: ProjectListField[]
  /** Where every column stands, the hidden ones too, once they were arranged by hand. */
  order?: ProjectListField[]
  onChange: (shown: ProjectListField[], order: ProjectListField[]) => void
}

export const projectFieldLabel = (field: ProjectListField): string =>
  ({
    tasks: t('columns.tasks'),
    timeline: t('columns.timeline'),
    actual: t('plan.actual'),
    expected: t('plan.expected'),
    deviation: t('plan.deviation'),
    state: t('plan.state'),
    members: t('columns.members'),
    due: t('columns.due')
  })[field]

const asFields = (ids: string[]): ProjectListField[] =>
  ids.flatMap((id) => PROJECT_LIST_FIELDS.filter((field) => field === id))

/** The project list's columns, dragged to reorder, the hidden ones faded in their place, and the way back to the usual ones. */
export function renderProjectFieldsPanel(parent: HTMLElement, props: ProjectFieldsProps): void {
  const body = parent.createDiv('pm-fields-pop')
  let order = placeHidden(PROJECT_LIST_FIELDS, props.shown, props.order)
  let shown = [...props.shown]

  const set = (nextOrder: ProjectListField[], isShown: (field: ProjectListField) => boolean): void => {
    order = nextOrder
    shown = order.filter(isShown)
    props.onChange(shown, order)
    render()
  }

  const render = (): void => {
    body.empty()
    renderVisibilityList(body, {
      showLabel: t('header.showField'),
      hideLabel: t('header.hideField'),
      lockedLabel: t('header.lockedField'),
      rows: [
        { id: 'project', label: t('columns.project'), hidden: false, locked: true },
        ...order.map((id) => ({ id, label: projectFieldLabel(id), hidden: !shown.includes(id) }))
      ],
      onToggle: (id) => {
        const was = shown
        set(order, (field) => (field === id ? !was.includes(field) : was.includes(field)))
      },
      onReorder: (ids) => {
        const was = shown
        set(asFields(ids), (field) => was.includes(field))
      }
    })

    new ChipButton(body.createDiv('pm-fields-foot pm-pop-section'))
      .setVariant('flat')
      .setLabel(t('header.defaultFields'))
      .setDisabled(shown.join() === DEFAULT_PROJECT_LIST_FIELDS.join() && order.join() === PROJECT_LIST_FIELDS.join())
      .onClick(() => set([...PROJECT_LIST_FIELDS], (field) => DEFAULT_PROJECT_LIST_FIELDS.includes(field)))
  }

  render()
}

export const openProjectFieldsPopover = (anchor: HTMLElement, props: ProjectFieldsProps): Popover =>
  Popover.show({ anchor, width: 260 }, (el) => renderProjectFieldsPanel(el, props))
