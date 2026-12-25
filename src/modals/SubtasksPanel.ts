import {
  type ResolvedProjectConfig,
  type Task,
  makeTask,
  isTerminalStatus,
  getCompleteStatusId,
  getDefaultStatusId,
  evenWeight,
  taskProgress,
  weighedTasks,
  t
} from '@dotpm/core'
import { renderNoteLink, Checkbox, IconButton } from '@dotpm/ui'
import { rollupLabels } from '#ui/ProgressRuleFields'
import { renderWeightBar } from '#ui/ShareBar'

export interface SubtasksPanelOpts {
  task: Task
  config: ResolvedProjectConfig
  openSubtask: (filePath: string) => void
  /** Optional parts left open, kept by the editor across its redraws. */
  shown: Set<string>
}

/** The header count is how many subtasks sit in a terminal status. */
export function renderSubtasksPanel(
  container: HTMLElement,
  { task, config, openSubtask, shown }: SubtasksPanelOpts
): void {
  const { statuses } = config
  const subSection = container.createDiv('pm-modal-section')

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

      new IconButton(row)
        .setIcon('x')
        .setTooltip(t('subtasks.remove'))
        .setRevealOnHover(true)
        .onClick(() => {
          task.subtasks = task.subtasks.filter((s) => s.id !== sub.id)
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
  addInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    const title = addInput.value.trim()
    if (!title) return
    task.subtasks.push(makeTask({ title, type: 'subtask' }))
    addInput.value = ''
    renderSubtasks()
    renderCount()
    renderWeights()
  })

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
}
