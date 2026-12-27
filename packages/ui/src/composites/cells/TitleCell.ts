import { type Task, t } from '@dotpm/core'
import { Chip } from '#primitives/Chip'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { IconButton } from '#primitives/IconButton'
import { renderMilestoneMark } from '../milestoneMark'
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
    // The add button keeps its room right behind the name, so showing it moves nothing.
    const name = inner.createSpan('pm-task-name')
    const titleSpan = name.createSpan({ text: task.title, cls: 'pm-task-title-text' })
    titleSpan.addEventListener('click', () => props.onTitleClick())

    // A click opens the task, so renaming has a button of its own; F2 and the row's menu press it.
    const rename = new IconButton(name)
      .setIcon('pencil')
      .setTooltip(t('taskMenu.rename'))
      .setRevealOnHover(true)
      .onClick((e) => {
        e.stopPropagation()
        makeInlineEdit({
          container: name,
          display: titleSpan,
          inputType: 'text',
          value: task.title,
          required: true,
          onSave: props.onTitleSave
        })
      })
    rename.el.addClass('pm-task-rename')

    new IconButton(name)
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
