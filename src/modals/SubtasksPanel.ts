import {
  type ResolvedProjectConfig,
  type Task,
  makeTask,
  isTerminalStatus,
  getDefaultPriorityId,
  priorityIcon,
  progressModeOf,
  progressSource,
  shownProgress,
  getCompleteStatusId,
  getDefaultStatusId,
  evenWeight,
  taskProgress,
  weighedTasks,
  t
} from '@dotpm/core'
import {
  renderAddButton,
  renderDateControl,
  renderSelectControl,
  renderNoteLink,
  Checkbox,
  IconButton
} from '@dotpm/ui'
import type { PersonPickerOpts } from '#ui/PersonPicker'
import { modeLabels, rollupLabels } from '#ui/ProgressRuleFields'
import { renderWeightBar } from '#ui/ShareBar'

export interface SubtasksPanelOpts {
  task: Task
  config: ResolvedProjectConfig
  openSubtask: (filePath: string) => void
  /** Optional parts left open, kept by the editor across its redraws. */
  shown: Set<string>
  /** What a subtask without a due date of its own goes by, in words. */
  inheritedDue?: string
  /** Written subtasks taken off and waiting for the save, in words, each with a way back. */
  pending: () => { text: string; undo: () => void }[]
  /** What taking off a subtask that has a note means is the reader's to say. `redraw` once it is settled. */
  removeWritten: (sub: Task, anchor: HTMLElement, redraw: () => void) => void
  renderPeople: (container: HTMLElement, people: Pick<PersonPickerOpts, 'selected' | 'add' | 'remove'>) => void
}

/**
 * The header count is how many subtasks sit in a terminal status. Returns what adds a title
 * still standing in the add field, for the editor to run before it saves.
 */
export function renderSubtasksPanel(
  container: HTMLElement,
  { task, config, openSubtask, shown, inheritedDue, pending, removeWritten, renderPeople }: SubtasksPanelOpts
): () => void {
  const { statuses, priorities, priorityIcons } = config
  const subSection = container.createDiv('pm-modal-section pm-subtasks')

  const subHeader = subSection.createDiv('pm-subtasks-header')
  const heading = subHeader.createEl('h4', { text: `${t('subtasks.heading')} `, cls: 'pm-modal-section-title' })
  const countEl = heading.createSpan({ cls: 'pm-subtasks-count' })

  const subList = subSection.createDiv('pm-modal-subtask-list')

  const renderCount = () => {
    const total = task.subtasks.length
    if (total === 0) {
      countEl.setText('')
      return
    }
    const done = task.subtasks.filter((s) => isTerminalStatus(s.status, statuses)).length
    countEl.setText(`${done}/${total}`)
  }

  /** Whether progress is typed in or follows the dates, as an icon that switches to the other. */
  const renderMode = (parent: HTMLElement, sub: Task, redrawDue: () => void): void => {
    parent.empty()
    const source = progressSource(sub, config)
    // Nothing to choose where the subtask is done, or adds up subtasks of its own.
    if (source !== 'own' && source !== 'by-date') return
    const labels = modeLabels()
    const mode = progressModeOf(sub, config)
    const other = mode === 'manual' ? 'by-date' : 'manual'
    const hint = mode === 'by-date' && source === 'own' ? t('progress.needsDates') : ''
    new IconButton(parent)
      .setIcon(mode === 'manual' ? 'hand' : 'calendar-clock')
      .setTooltip([t('subtasks.mode', { mode: labels[mode], other: labels[other] }), hint].filter(Boolean).join('\n'))
      .onClick(() => {
        // Taken over by hand from where the dates had brought it.
        if (mode === 'by-date') sub.progress = shownProgress(sub, config)
        sub.progressMode = other
        // Following the dates takes dates of its own: those it went by until now, its parent's.
        if (other === 'by-date') {
          sub.due ||= task.due
          if (!sub.start && task.start && task.start <= sub.due) sub.start = task.start
          redrawDue()
        }
        renderMode(parent, sub, redrawDue)
      })
      .el.toggleClass('is-active', mode === 'by-date')
  }

  /** What is worth settling here; the rest is on the subtask's own page. */
  const renderBasics = (row: HTMLElement, sub: Task): void => {
    const due = row.createDiv('pm-subtask-due')
    const drawDue = (): void => {
      due.empty()
      renderDateControl({
        container: due,
        value: sub.due,
        emptyLabel: inheritedDue ?? t('taskForm.setDueDate'),
        onChange: (value) => {
          sub.due = value
          drawDue()
          renderMode(modeEl, sub, drawDue)
        }
      })
    }
    const priority = row.createDiv('pm-subtask-priority')
    const drawPriority = (): void => {
      priority.empty()
      renderSelectControl({
        container: priority,
        value: sub.priority,
        options: priorities.map(({ id, label, color }) => ({
          id,
          label,
          color,
          icon: priorityIcon(priorities, id, priorityIcons)
        })),
        width: 150,
        onChange: (id) => {
          sub.priority = id
          drawPriority()
        }
      })
    }
    renderPeople(row.createDiv('pm-subtask-people'), {
      selected: () => sub.assignees,
      add: (value) => {
        if (!sub.assignees.includes(value)) sub.assignees = [...sub.assignees, value]
      },
      remove: (value) => {
        sub.assignees = sub.assignees.filter((person) => person !== value)
      }
    })
    const modeEl = row.createDiv('pm-subtask-mode')
    drawDue()
    drawPriority()
    renderMode(modeEl, sub, drawDue)
  }

  const renderSubtasks = () => {
    subList.empty()
    for (const sub of task.subtasks) {
      const row = subList.createDiv('pm-modal-subtask-row')

      const done = isTerminalStatus(sub.status, statuses)

      new Checkbox(row)
        .setChecked(done)
        .setAriaLabel(t('subtasks.done', { title: sub.title }))
        .onChange((checked) => {
          sub.status = checked ? getCompleteStatusId(statuses) : getDefaultStatusId(statuses)
          sub.progress = checked ? 100 : 0
          renderSubtasks()
          renderCount()
          renderWeights()
        })

      // A subtask typed into the add field below has no note yet, so there is nothing to
      // open until the editor saves.
      const cls = done ? 'pm-subtask-title pm-subtask-title--done' : 'pm-subtask-title'
      const filePath = sub.filePath
      if (filePath) {
        renderNoteLink(row, { label: sub.title, path: filePath, open: () => openSubtask(filePath), cls })
      } else {
        row.createSpan({ text: sub.title, cls })
      }
      renderBasics(row, sub)

      const redraw = (): void => {
        renderSubtasks()
        renderCount()
        renderWeights()
      }
      const remove = new IconButton(row).setIcon('x').setTooltip(t('subtasks.remove')).setRevealOnHover(true)
      remove.onClick(() => {
        if (filePath) {
          removeWritten(sub, remove.el, redraw)
          return
        }
        task.subtasks = task.subtasks.filter((s) => s.id !== sub.id)
        redraw()
      })
    }
    for (const { text, undo } of pending()) {
      const row = subList.createDiv('pm-modal-subtask-row pm-subtask-pending')
      row.createSpan({ cls: 'pm-subtask-title pm-card-note', text })
      const back = row.createEl('button', { cls: 'pm-update-link', text: t('subtasks.undoRemove') })
      back.addEventListener('click', () => {
        undo()
        renderSubtasks()
        renderCount()
        renderWeights()
      })
    }
  }

  renderSubtasks()
  renderCount()

  const addRow = subSection.createDiv('pm-modal-subtask-row pm-subtask-add-row')
  addRow.createSpan({ cls: 'pm-subtask-checkbox-ghost', attr: { 'aria-hidden': 'true' } })
  const addInput = addRow.createEl('input', {
    cls: 'pm-subtask-add-input',
    attr: { placeholder: t('subtasks.addPlaceholder') }
  })
  const addTyped = (): void => {
    const title = addInput.value.trim()
    if (!title) return
    draft.title = title
    task.subtasks.push(draft)
    addInput.value = ''
    startDraft()
    syncAdd()
    renderSubtasks()
    renderCount()
    renderWeights()
  }
  const basics = addRow.createDiv('pm-subtask-basics')
  let draft: Task
  const startDraft = (): void => {
    draft = makeTask({
      title: '',
      type: 'subtask',
      status: getDefaultStatusId(statuses),
      priority: getDefaultPriorityId(priorities)
    })
    basics.empty()
    renderBasics(basics, draft)
  }
  startDraft()
  const addBtn = renderAddButton(subSection.createDiv('pm-subtask-add'), t('subtasks.add'), () => {
    addTyped()
    addInput.focus()
  })
  addInput.addEventListener('keydown', (e) => {
    // While an input method is open, Enter picks its suggestion.
    if (e.key === 'Enter' && !e.isComposing) addTyped()
  })

  const syncAdd = (): void => {
    addBtn.disabled = !addInput.value.trim()
  }
  addInput.addEventListener('input', syncAdd)
  syncAdd()

  const weightsEl = subSection.createDiv('pm-subtask-weights')
  /** Changes the draft only: the subtasks' notes are written when the editor saves. */
  function renderWeights(): void {
    weightsEl.empty()
    const weighed = weighedTasks(task.subtasks, config)
    if (weighed.length < 2) return
    const details = weightsEl.createEl('details')
    details.open = shown.has('subtaskWeights')
    details.addEventListener('toggle', () => {
      if (details.open) shown.add('subtaskWeights')
      else shown.delete('subtaskWeights')
    })
    details.createEl('summary', { text: t('weights.subtasksHeading') })
    const rollup = config.progressRollup
    if (rollup !== 'weight') {
      details.createDiv({ cls: 'pm-modal-hint', text: t('weights.unused', { rollup: rollupLabels()[rollup] }) })
      return
    }
    details.createDiv({ cls: 'pm-modal-hint', text: t('weights.hint') })
    renderWeightBar(details, {
      parts: weighed.map(({ task: sub }) => ({
        id: sub.id,
        title: sub.title,
        value: taskProgress(sub, config)
      })),
      weights: weighed.map(({ weight }) => weight),
      onChange: (weights) => {
        weighed.forEach((entry, i) => {
          if (entry.weight === weights[i]) return
          entry.weight = weights[i]
          entry.task.progressWeight = weights[i]
        })
      },
      onEven: () => {
        for (const { task: sub } of weighed) sub.progressWeight = evenWeight(sub, config.defaultTaskWeight)
        renderWeights()
      }
    })
  }
  renderWeights()
  return addTyped
}
