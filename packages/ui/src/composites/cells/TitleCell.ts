import { type Task, isKeyMilestone, t } from '@dotpm/core'
import { setTooltip } from '#platform'
import { Chip } from '#primitives/Chip'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { IconButton } from '#primitives/IconButton'
import { renderTreeGuides } from '../treeGuides'
import { makeInlineEdit } from './inlineEdit'

export interface TitleCellProps {
  task: Task
  /** One entry per indent column: does an ancestor at that column still have rows below it. Null draws no connectors. */
  treeGuides: boolean[] | null
  isLastChild: boolean
  /** Shown under its parent, which already says it is a subtask. */
  nested: boolean
  /** Folds the subtasks. Left out for a task without any. */
  fold?: { collapsed: boolean; onToggle: () => unknown }
  onTitleClick: () => void
  onTitleSave: (newTitle: string) => Promise<void>
  onAddSubtask: () => void
}

/** The toggle left of a name, or as much room without one, so that names line up. */
export function renderFoldSlot(
  cell: HTMLElement,
  fold?: { collapsed: boolean; onToggle: () => unknown },
  subject?: string
): void {
  cell.addClass('pm-table-cell-title--fold')
  const slot = cell.createSpan('pm-table-fold')
  if (fold) new CollapseToggle(slot, { ...fold, subject })
}

/** The diamond a milestone has everywhere else, ringed for a key one. */
function renderMilestoneMark(parent: HTMLElement, task: Task): void {
  const key = isKeyMilestone(task)
  const mark = parent.createSpan('pm-table-milestone')
  mark.toggleClass('pm-table-milestone--key', key)
  mark.setAttr('role', 'img')
  setTooltip(mark, t(key ? 'plan.keyMilestone' : 'taskForm.typeMilestone'))
}

export class TitleCell {
  el: HTMLTableCellElement

  constructor(parentRow: HTMLElement, props: TitleCellProps) {
    const { task } = props
    this.el = parentRow.createEl('td', { cls: 'pm-table-cell-title' })
    renderTreeGuides(this.el, props.treeGuides, props.isLastChild)
    this.el.toggleClass('pm-table-cell-title--leaf', !props.fold)
    renderFoldSlot(this.el, props.fold)
    // A badge that doesn't fit beside the title goes under it: the title never gives way.
    const inner = this.el.createDiv('pm-table-title-inner')

    if (task.type === 'milestone') {
      // In the empty toggle slot, so names stay in line; beside the name when the toggle has it.
      const slot = this.el.querySelector<HTMLElement>('.pm-table-fold')
      renderMilestoneMark(props.fold || !slot ? inner : slot, task)
      this.el.addClass('pm-table-cell-title--milestone')
    }
    const titleSpan = inner.createSpan({ text: task.title, cls: 'pm-task-title-text' })
    titleSpan.addEventListener('click', () => props.onTitleClick())
    titleSpan.addEventListener('dblclick', (e) => {
      e.stopPropagation()
      makeInlineEdit({
        container: inner,
        display: titleSpan,
        inputType: 'text',
        value: task.title,
        onSave: props.onTitleSave
      })
    })

    new IconButton(this.el)
      .setIcon('plus')
      .setTooltip(t('taskMenu.addSubtask'))
      .setRevealOnHover(true)
      .onClick((e) => {
        e.stopPropagation()
        props.onAddSubtask()
      })

    if (task.type === 'subtask' && !props.nested) {
      new Chip(inner)
        .setLabel(t('chip.subtask'))
        .setVariant('solid')
        .setSize('sm')
        .setColor('var(--color-green)')
        .setTooltip(t('taskForm.typeSubtask'))
    }
    if (task.recurrence) {
      new Chip(inner)
        .setLabel(t('chip.recurring'))
        .setVariant('solid')
        .setSize('sm')
        .setColor('var(--color-blue)')
        .setTooltip(t('chip.recurringTooltip'))
    }
    if (task.archived) {
      new Chip(inner)
        .setLabel(t('common.archived'))
        .setVariant('solid')
        .setSize('sm')
        .setColor('var(--text-muted)')
        .setTooltip(t('common.archived'))
    }
  }
}
