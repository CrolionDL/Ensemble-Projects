import { type App, ButtonComponent, Modal } from 'obsidian'
import {
  type ConflictChoice,
  type EditConflict,
  type ResolvedProjectConfig,
  formatDate,
  stringifyCustomValue,
  t
} from '@dotpm/core'

const MAX_TEXT = 120

function fieldName({ kind, field }: EditConflict): string {
  if (kind !== 'field' || !field) return ''
  const names: Partial<Record<NonNullable<EditConflict['field']>, string>> = {
    title: t('columns.task'),
    description: t('common.description'),
    status: t('columns.status'),
    priority: t('columns.priority'),
    start: t('update.start'),
    due: t('update.due'),
    completed: t('update.completed'),
    progress: t('columns.progress'),
    assignees: t('columns.assignees'),
    dependencies: t('taskForm.dependsOn')
  }
  return names[field] ?? field
}

function valueText(value: unknown, field: EditConflict['field'], config: ResolvedProjectConfig): string {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'string') {
    if (field === 'status') return config.statuses.find(({ id }) => id === value)?.label ?? value
    if (field === 'priority') return config.priorities.find(({ id }) => id === value)?.label ?? value
    if (field === 'start' || field === 'due' || field === 'completed') return formatDate(value)
  }
  if (typeof value === 'number' && field === 'progress') return `${value}%`
  const flat = Array.isArray(value) ? value.every((entry) => typeof entry === 'string') : typeof value !== 'object'
  const text =
    Array.isArray(value) && flat ? value.join(', ') : flat ? stringifyCustomValue(value) : JSON.stringify(value)
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text || '—'
}

/** Lists what was changed both here and elsewhere, for one of the two to be kept. */
class EditConflictModal extends Modal {
  private choice: ConflictChoice | null = null

  constructor(
    app: App,
    private conflicts: EditConflict[],
    private config: ResolvedProjectConfig,
    private canGoBack: boolean,
    private resolve: (choice: ConflictChoice | null) => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl } = this
    this.modalEl.addClass('pm-modal', 'pm-review')
    this.setTitle(t('conflict.title'))
    contentEl.createDiv({ cls: 'pm-review-hint', text: t(this.canGoBack ? 'conflict.hint' : 'conflict.hintClosed') })
    const table = contentEl.createDiv('pm-review-scroll').createEl('table', { cls: 'pm-review-table' })
    const header = table.createEl('thead').createEl('tr')
    for (const text of [t('columns.task'), t('update.field'), t('conflict.theirs'), t('conflict.mine')]) {
      header.createEl('th', { text })
    }
    const body = table.createEl('tbody')
    for (const conflict of this.conflicts) {
      const row = body.createEl('tr')
      const { kind, field, taskTitle, theirs, mine } = conflict
      row.createEl('td', { text: taskTitle })
      row.createEl('td', { text: fieldName(conflict) })
      const there =
        kind === 'field' ? valueText(theirs, field, this.config) : t(`conflict.${kind === 'gone' ? 'gone' : 'changed'}`)
      const here =
        kind === 'field'
          ? valueText(mine, field, this.config)
          : t(kind === 'gone' ? 'conflict.changedLost' : 'conflict.removed')
      row.createEl('td', { cls: 'pm-review-value', text: there })
      row.createEl('td', { cls: 'pm-review-value', text: here })
    }
    const buttons = contentEl.createDiv('pm-modal-btn-row')
    const pick = (choice: ConflictChoice | null) => (): void => {
      this.choice = choice
      this.close()
    }
    if (this.canGoBack) new ButtonComponent(buttons).setButtonText(t('conflict.back')).onClick(pick(null))
    new ButtonComponent(buttons).setButtonText(t('conflict.keepTheirs')).onClick(pick('theirs'))
    new ButtonComponent(buttons).setButtonText(t('conflict.keepMine')).setCta().onClick(pick('mine'))
  }

  onClose(): void {
    this.contentEl.empty()
    this.resolve(this.choice)
  }
}

/** Null when it was put off, with nothing chosen. `canGoBack` says the editor is still there to return to. */
export function resolveEditConflicts(
  app: App,
  conflicts: EditConflict[],
  config: ResolvedProjectConfig,
  canGoBack: boolean
): Promise<ConflictChoice | null> {
  return new Promise((resolve) => {
    new EditConflictModal(app, conflicts, config, canGoBack, resolve).open()
  })
}
