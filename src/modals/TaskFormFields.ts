import { openPredecessorsText, predecessorText } from '#ui/predecessors'
import type PMPlugin from '#main'
import {
  type Project,
  type Task,
  type TaskType,
  type Recurrence,
  type ProgressRules,
  type ProgressScale,
  STATE_THRESHOLDS,
  collectAllAssignees,
  collectAllTags,
  flattenTasks,
  formatScale,
  progressChoices,
  shownProgress,
  reaches,
  isTerminalStatus,
  priorityIcon,
  stringToColor,
  completionOutcome,
  relativeDue,
  t
} from '@dotpm/core'
import {
  renderPropRow,
  renderSelectControl,
  renderDateControl,
  renderMultiSelect,
  renderAddProperty,
  type SelectItem,
  type HiddenProperty,
  setTooltip
} from '@dotpm/ui'
import { renderCustomFieldInput } from './CustomFieldInputs'
import { RULE_TEXT, progressFixedReason, renderRuleInput, ruleSource } from '#ui/ProgressRuleFields'
import { renderPersonPicker } from '#ui/PersonPicker'
import { renderThresholdFields } from '#ui/ThresholdFields'

export interface TaskFormFieldsContext {
  task: Task
  project: Project
  plugin: PMPlugin
  parentId: string | null
  setParentId: (id: string | null) => void
  rerender: () => void
  shownExtras: Set<string>
  /** Tasks waiting for this one, edited in place. They hold the dependency, so saving writes their notes. */
  blocks: Set<string>
  /** Leaves the editor for the task a dependency names. */
  openTask: (path: string) => void
}

const typeOptions = (): SelectItem[] => [
  { id: 'task', label: t('taskForm.typeTask'), icon: 'square-check-big' },
  { id: 'subtask', label: t('taskForm.typeSubtask'), icon: 'git-branch' },
  { id: 'milestone', label: t('taskForm.typeMilestone'), icon: 'diamond' }
]

const repeatOptions = (): SelectItem[] => [
  { id: 'none', label: t('taskForm.repeatNone'), icon: 'repeat' },
  { id: 'daily', label: t('taskForm.repeatDaily'), icon: 'repeat' },
  { id: 'weekly', label: t('taskForm.repeatWeekly'), icon: 'repeat' },
  { id: 'monthly', label: t('taskForm.repeatMonthly'), icon: 'repeat' },
  { id: 'yearly', label: t('taskForm.repeatYearly'), icon: 'repeat' }
]

/**
 * The property grid. Core properties always show; the rest hide when empty behind "Add
 * property". Single-selects and dates re-render the form on change; multi-selects mutate
 * the task in place and refresh their own chips.
 */
export function renderTaskFormFields(container: HTMLElement, ctx: TaskFormFieldsContext): void {
  const { task, project, plugin, rerender, shownExtras, blocks } = ctx
  const config = plugin.store.configFor(project)
  const { statuses, priorities, priorityIcons, customFields } = config
  const grid = container.createDiv('pm-prop-grid')
  const hasThresholds = STATE_THRESHOLDS.some((key) => task[key] !== undefined)

  renderPropRow(
    grid,
    t('taskForm.type'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.type,
        options: typeOptions(),
        onChange: (id) => {
          task.type = id as TaskType
          if (id === 'milestone') {
            task.start = ''
            task.progress = 0
          }
          if (id !== 'subtask') ctx.setParentId(null)
          rerender()
        }
      })
      return cell
    },
    'shapes'
  )

  // The parent picker shares the type row and shows only for subtasks; an empty cell holds
  // the column otherwise, so switching type never reflows the grid.
  if (task.type === 'subtask') {
    renderPropRow(
      grid,
      t('taskForm.parentTask'),
      () => {
        const cell = createDiv('pm-prop-value')
        const parents = flattenTasks(project.tasks)
          .map((f) => f.task)
          .filter((other) => other.id !== task.id)
        renderSelectControl({
          container: cell,
          value: ctx.parentId,
          options: [
            { id: '', label: t('common.noParent') },
            ...parents.map((other) => ({ id: other.id, label: other.title }))
          ],
          placeholder: t('taskForm.selectParent'),
          search: true,
          searchPlaceholder: t('taskForm.searchTasks'),
          width: 230,
          onChange: (id) => {
            ctx.setParentId(id || null)
            rerender()
          }
        })
        return cell
      },
      'corner-up-right'
    )
  } else {
    grid.createDiv()
  }

  renderPropRow(
    grid,
    t('taskForm.status'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.status,
        options: statuses.map((s) => ({ id: s.id, label: s.label, color: s.color, icon: s.icon || undefined })),
        onChange: (id) => {
          task.status = id
          rerender()
        }
      })
      return cell
    },
    'circle-dot'
  )

  renderPropRow(
    grid,
    t('taskForm.priority'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.priority,
        options: priorities.map((p) => ({
          id: p.id,
          label: p.label,
          color: p.color,
          icon: priorityIcon(priorities, p.id, priorityIcons)
        })),
        onChange: (id) => {
          task.priority = id
          rerender()
        }
      })
      return cell
    },
    'flag'
  )

  renderPropRow(
    grid,
    task.type === 'milestone' ? t('taskForm.date') : t('taskForm.due'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderDateControl({
        container: cell,
        value: task.due,
        emptyLabel: t('taskForm.setDueDate'),
        hint: isTerminalStatus(task.status, statuses) ? null : relativeDue(task.due),
        onChange: (v) => {
          task.due = v
          rerender()
        }
      })
      return cell
    },
    'calendar-clock'
  )

  // Start shares the dates row with Due. Milestones have no start, so an empty cell holds
  // the slot and Assignees still leads the next row.
  if (task.type !== 'milestone') {
    renderPropRow(
      grid,
      t('taskForm.start'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderDateControl({
          container: cell,
          value: task.start,
          emptyLabel: t('taskForm.setStart'),
          onChange: (v) => {
            task.start = v
            rerender()
          }
        })
        return cell
      },
      'play'
    )
  } else {
    renderPropRow(
      grid,
      t('plan.keyMilestone'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderSelectControl({
          container: cell,
          value: task.keyMilestone ? 'yes' : 'no',
          options: [
            { id: 'no', label: t('common.no') },
            { id: 'yes', label: t('common.yes') }
          ],
          onChange: (id) => {
            task.keyMilestone = id === 'yes' || undefined
            rerender()
          }
        })
        if (task.keyMilestone) cell.createSpan({ cls: 'pm-modal-hint', text: t('plan.keyMilestoneHint') })
        return cell
      },
      'milestone'
    )
  }

  renderPropRow(
    grid,
    t('task.external'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.external ? 'yes' : 'no',
        options: [
          { id: 'no', label: t('common.no') },
          { id: 'yes', label: t('common.yes') }
        ],
        onChange: (id) => {
          task.external = id === 'yes' || undefined
          rerender()
        }
      })
      setTooltip(cell, t('task.externalHint'))
      return cell
    },
    'share-2'
  )

  renderPropRow(
    grid,
    t('taskForm.assignees'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderPersonPicker({
        container: cell,
        plugin,
        sourcePath: task.filePath ?? project.filePath,
        extra: () => [...project.teamMembers, ...collectAllAssignees(project.tasks)],
        addLabel: t('taskForm.assign'),
        selected: () => task.assignees,
        add: (value) => {
          if (!task.assignees.includes(value)) task.assignees.push(value)
        },
        remove: (value) => {
          task.assignees = task.assignees.filter((a) => a !== value)
        }
      })
      return cell
    },
    'users'
  )

  if (task.completed || isTerminalStatus(task.status, statuses)) {
    renderPropRow(
      grid,
      t('taskForm.completed'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderDateControl({
          container: cell,
          value: task.completed,
          emptyLabel: t('taskForm.setDate'),
          hint: completionOutcome(task.due, task.completed),
          onChange: (v) => {
            task.completed = v
            rerender()
          }
        })
        return cell
      },
      'circle-check-big'
    )
  }

  if (task.type !== 'milestone') {
    renderPropRow(
      grid,
      t('taskForm.progress'),
      () => {
        const cell = createDiv('pm-prop-value')
        const shown = shownProgress(task, config)
        const fixed = progressFixedReason(task, config)
        if (fixed) {
          cell.createSpan({ cls: 'pm-prop-inline-label', text: `${shown}%` })
          cell.createSpan({ cls: 'pm-modal-hint', text: fixed })
          return cell
        }
        const choices = progressChoices(task, config)
        // A number stored before the scale changed stays visible until another is picked.
        if (!choices.includes(shown)) choices.push(shown)
        renderSelectControl({
          container: cell,
          value: String(shown),
          options: choices.sort((a, b) => a - b).map((value) => ({ id: String(value), label: `${value}%` })),
          onChange: (id) => {
            task.progress = Number(id)
            rerender()
          }
        })
        return cell
      },
      'percent'
    )
  }

  const inherited = (key: keyof ProgressRules, value: string): string =>
    t('progress.inherited', { value, source: ruleSource(plugin, project.filePath, key, true) })
  if (task.progressWeight !== undefined || shownExtras.has('weight')) {
    renderPropRow(
      grid,
      t('progress.weight'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderRuleInput<number>({
          container: cell,
          value: task.progressWeight,
          inherited:
            task.type === 'milestone'
              ? t('progress.defaultValue', { value: '0' })
              : inherited('defaultTaskWeight', String(config.defaultTaskWeight)),
          rule: RULE_TEXT.weight,
          onChange: (value) => {
            task.progressWeight = value
            rerender()
          }
        })
        return cell
      },
      'scale'
    )
  }
  if (task.progressScale !== undefined || shownExtras.has('scale')) {
    renderPropRow(
      grid,
      t('progress.scale'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderRuleInput<ProgressScale>({
          container: cell,
          value: task.progressScale,
          inherited: inherited('progressScale', formatScale(config.progressScale)),
          rule: RULE_TEXT.scale,
          onChange: (value) => {
            task.progressScale = value
            rerender()
          }
        })
        return cell
      },
      'ruler'
    )
  }
  if (task.progressCeiling !== undefined || shownExtras.has('ceiling')) {
    renderPropRow(
      grid,
      t('progress.ceiling'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderRuleInput<number>({
          container: cell,
          value: task.progressCeiling,
          inherited: inherited('progressCeiling', `${config.progressCeiling}%`),
          rule: RULE_TEXT.ceiling,
          onChange: (value) => {
            task.progressCeiling = value
            rerender()
          }
        })
        return cell
      },
      'shield-check'
    )
  }

  const ref = plugin.index.projectRef(project.filePath)
  if (ref && (hasThresholds || shownExtras.has('thresholds'))) {
    renderThresholdFields(grid, {
      plugin,
      own: task,
      above: [...plugin.index.ancestorRefs(ref.path), ref],
      onChange: (key, value) => {
        Object.assign(task, { [key]: value })
        // Clearing the last one keeps the rows, so another can still be set.
        shownExtras.add('thresholds')
        rerender()
      },
      icon: 'gauge'
    })
  }

  if (task.recurrence || shownExtras.has('repeat')) {
    renderPropRow(
      grid,
      t('taskForm.repeat'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderSelectControl({
          container: cell,
          value: task.recurrence?.interval ?? 'none',
          options: repeatOptions(),
          onChange: (id) => {
            if (id === 'none') {
              task.recurrence = undefined
            } else {
              task.recurrence = {
                interval: id as Recurrence['interval'],
                every: task.recurrence?.every ?? 1,
                endDate: task.recurrence?.endDate
              }
            }
            rerender()
          }
        })
        return cell
      },
      'repeat'
    )
  }

  const tagsRow = renderPropRow(
    grid,
    t('taskForm.tags'),
    () => {
      const cell = createDiv('pm-prop-value')
      const projectTags = collectAllTags(project.tasks)
      renderMultiSelect({
        container: cell,
        search: true,
        addLabel: t('taskForm.addTags'),
        placeholder: t('taskForm.findOrCreate'),
        tag: true,
        colorFor: plugin.settings.showTagColors ? (tag) => stringToColor(tag) : undefined,
        selected: () => task.tags,
        options: () => projectTags.map((tag) => ({ id: tag, label: tag })),
        add: (id) => {
          if (!task.tags.includes(id)) task.tags.push(id)
        },
        remove: (id) => {
          task.tags = task.tags.filter((tag) => tag !== id)
        },
        create: (label) => {
          if (!task.tags.includes(label)) task.tags.push(label)
        }
      })
      return cell
    },
    'tag'
  )
  tagsRow.addClass('pm-prop-row--wide')

  const ownTasks = flattenTasks(project.tasks)
    .map((f) => f.task)
    .filter((other) => other.id !== task.id)
  const ownIds = new Set(ownTasks.map((other) => other.id))
  // Tasks in other projects can be depended on too, so the picker offers the whole
  // vault, this project first and everything else labelled with its project.
  const foreign = plugin.index
    .allTaskRefs()
    .filter((ref) => ref.id !== task.id && !ownIds.has(ref.id))
    .map((ref) => ({
      id: ref.id,
      label: ref.projectPath
        ? `${ref.title}  ·  ${plugin.index.projectRef(ref.projectPath)?.title ?? ''}`.trimEnd()
        : ref.title
    }))
  const allTasks: { id: string; label: string }[] = [
    ...ownTasks.map((other) => ({ id: other.id, label: other.title })),
    ...foreign
  ]
  const titleOf = (id: string) => allTasks.find((entry) => entry.id === id)?.label ?? id
  const known = (id: string) => allTasks.some((entry) => entry.id === id)
  const linkFor = (id: string) => {
    const path = plugin.index.task(id)?.path
    return path ? { path, open: () => ctx.openTask(path) } : null
  }
  /** Who waits on whom as this form has it, so neither list offers a task that would close a cycle. */
  const draftEdges = (): Map<string, string[]> => {
    const edges = new Map(
      [...plugin.index.dependentsMap()].map(([id, waiting]) => [id, waiting.filter((other) => other !== task.id)])
    )
    edges.set(task.id, [...blocks])
    for (const id of task.dependencies) edges.set(id, [...(edges.get(id) ?? []), task.id])
    return edges
  }
  const dependencyList = {
    search: true,
    addLabelMore: t('common.addAnother'),
    placeholder: t('taskForm.searchTasks'),
    depsList: true,
    labelFor: titleOf,
    linkFor
  }
  const depRow = renderPropRow(
    grid,
    t('taskForm.dependsOn'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderMultiSelect({
        ...dependencyList,
        container: cell,
        addLabel: t('taskForm.addDependency'),
        selected: () => task.dependencies.filter(known),
        options: () => {
          // Built once per open, not once per candidate. A predecessor chain can leave
          // this project and come back, so every candidate is checked against the vault.
          const edges = draftEdges()
          return allTasks.filter((entry) => task.dependencies.includes(entry.id) || !reaches(edges, task.id, entry.id))
        },
        add: (id) => {
          if (!task.dependencies.includes(id)) task.dependencies.push(id)
          drawSummary()
        },
        remove: (id) => {
          task.dependencies = task.dependencies.filter((d) => d !== id)
          drawSummary()
        }
      })
      const summaryEl = cell.createDiv('pm-prop-predecessors')
      // For information only: a milestone is done when its status says so.
      function drawSummary(): void {
        summaryEl.empty()
        const summary = task.type === 'milestone' ? plugin.index.predecessorSummary(task.dependencies) : null
        if (!summary) return
        summaryEl.createDiv({ text: predecessorText(summary) })
        if (summary.open.length) summaryEl.createDiv({ text: openPredecessorsText(summary) })
      }
      drawSummary()
      return cell
    },
    'link-2'
  )
  depRow.addClass('pm-prop-row--wide')

  const blocksRow = renderPropRow(
    grid,
    t('taskForm.blocks'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderMultiSelect({
        ...dependencyList,
        container: cell,
        addLabel: t('taskForm.addBlocked'),
        selected: () => [...blocks].filter(known),
        options: () => {
          const edges = draftEdges()
          return allTasks.filter((entry) => blocks.has(entry.id) || !reaches(edges, entry.id, task.id))
        },
        add: (id) => blocks.add(id),
        remove: (id) => blocks.delete(id)
      })
      return cell
    },
    'link-2'
  )
  blocksRow.addClass('pm-prop-row--wide')

  const hidden: HiddenProperty[] = []
  if (!task.recurrence && !shownExtras.has('repeat')) {
    hidden.push({ id: 'repeat', label: t('taskForm.repeat'), icon: 'repeat' })
  }
  if (task.progressWeight === undefined && !shownExtras.has('weight')) {
    hidden.push({ id: 'weight', label: t('progress.weight'), icon: 'scale' })
  }
  if (task.progressScale === undefined && !shownExtras.has('scale')) {
    hidden.push({ id: 'scale', label: t('progress.scale'), icon: 'ruler' })
  }
  if (task.progressCeiling === undefined && !shownExtras.has('ceiling')) {
    hidden.push({ id: 'ceiling', label: t('progress.ceiling'), icon: 'shield-check' })
  }
  if (!hasThresholds && !shownExtras.has('thresholds')) {
    hidden.push({ id: 'thresholds', label: t('plan.thresholds'), icon: 'gauge' })
  }
  if (hidden.length > 0) {
    const addCell = grid.createDiv('pm-prop-add-cell')
    renderAddProperty(addCell, hidden, (id) => {
      shownExtras.add(id)
      rerender()
    })
  }

  if (customFields.length > 0) {
    const cfSection = container.createDiv('pm-modal-section')
    cfSection.createEl('h4', { text: t('settings.customFields.name'), cls: 'pm-modal-section-title' })
    const cfGrid = cfSection.createDiv('pm-prop-grid')
    for (const cf of customFields) {
      renderPropRow(cfGrid, cf.name, () => renderCustomFieldInput(cf, task, project, plugin, rerender))
    }
  }
}
