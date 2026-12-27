import { openPredecessorsText, predecessorText } from '#ui/predecessors'
import type PMPlugin from '#main'
import {
  PROGRESS_MODES,
  progressModeOf,
  progressSource,
  type ResolvedProjectConfig,
  isKeyMilestone,
  type Project,
  type Task,
  type TaskType,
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
  t,
  findParentId,
  findTaskById,
  formatDateShort,
  type CustomFieldDef,
  type TaskField,
  type TaskModule,
  DEFAULT_TASK_LAYOUT,
  TASK_FIELDS,
  arrangeFields,
  getDefaultPriorityId,
  getDefaultStatusId,
  type WorkdaySettings,
  type DueTone,
  workCalendar
} from '@dotpm/core'
import {
  renderPropRow,
  renderSelectControl,
  renderDateControl,
  renderMultiSelect,
  renderAddProperty,
  renderDepRow,
  type SelectItem,
  setTooltip
} from '@dotpm/ui'
import { projectOwners } from '#store/Distribution'
import { linkedRefs } from '../views/linkedRefs'
import { renderCustomFieldInput } from './CustomFieldInputs'
import {
  RULE_TEXT,
  checkText,
  modeLabels,
  progressFixedReason,
  renderRuleInput,
  ruleSource
} from '#ui/ProgressRuleFields'
import { KEY_MILESTONE_ICON, MILESTONE_ICON } from '#ui/icons'
import { renderPersonPicker } from '#ui/PersonPicker'
import { renderThresholdFields } from '#ui/ThresholdFields'
import { taskPart } from '#ui/taskLayout'

/** The finish date a task without its own goes by: the nearest one above it. */
export function inheritedDue(project: Project, parentId: string | null): string | undefined {
  const seen = new Set<string>()
  for (let id = parentId; id && !seen.has(id); id = findParentId(project, id)) {
    seen.add(id)
    const due = findTaskById(project, id)?.due
    if (due) return t('taskForm.inheritedDue', { date: formatDateShort(due) })
  }
  return undefined
}

export interface TaskFormFieldsContext {
  task: Task
  project: Project
  plugin: PMPlugin
  parentId: string | null
  setParentId: (id: string | null) => void
  rerender: () => void
  /** Set while the task can still go to another project. */
  setProject?: (path: string) => void
  shownExtras: Set<string>
  /** Tasks waiting for this one, edited in place. They hold the dependency, so saving writes their notes. */
  blocks: Set<string>
  /** The sub-projects this task is handed down to, by path, edited in place. Saving writes the tasks there. */
  targets: Set<string>
  /** Leaves the editor to bring the tasks handed down in line with this one. */
  syncCopies: () => void
  /** Parts of the page the template leaves out and this task has nothing in. */
  hiddenModules: TaskModule[]
  /** Leaves the editor for the task a dependency names. */
  openTask: (path: string) => void
}

/** A choice of its own in the list of types. The note still says milestone, with the mark beside it. */
const KEY_MILESTONE = 'key-milestone'

const typeOptions = (): SelectItem[] => [
  { id: 'task', label: t('taskForm.typeTask'), icon: 'square-check-big' },
  { id: 'subtask', label: t('taskForm.typeSubtask'), icon: 'git-branch' },
  { id: 'milestone', label: t('taskForm.typeMilestone'), icon: MILESTONE_ICON },
  { id: KEY_MILESTONE, label: t('plan.keyMilestone'), icon: KEY_MILESTONE_ICON }
]

/** Text too long to read in half the width. The short fields around it close up over the gap. */
const needsWholeRow = (value: unknown): boolean => typeof value === 'string' && value.length > 24

/** The working days left, after "Today" or "Tomorrow" where that says more. */
function dueHint(due: string, settings: WorkdaySettings): { text: string; tone: DueTone } | null {
  const left = workCalendar(settings).leftText(due)
  const near = relativeDue(due)
  if (!left) return near
  const text = near?.tone === 'today' ? `${near.text} · ${left}` : left
  return { text, tone: near?.tone ?? 'outcome' }
}

interface FormField {
  /** False where the task can't have it. */
  applies?: boolean
  /** Holds something other than what a new task starts out with, so it shows whatever the template says. */
  filled: boolean
  render: (grid: HTMLElement) => void
}

const hasValue = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== '' && value !== false

/** The day a new task gets as its start. */
const createdOn = (task: Task): string => new Date(task.createdAt).toLocaleDateString('sv')

/**
 * The properties, two to a row in the order the project's template lists them. What the
 * template leaves out shows once it holds something, and until then waits behind "Add
 * property", together with `hiddenModules`. Single-selects and dates re-render the form on
 * change; multi-selects mutate the task in place and refresh their own chips.
 */
export function renderTaskFormFields(container: HTMLElement, ctx: TaskFormFieldsContext): void {
  const { task, project, plugin, rerender, shownExtras, blocks } = ctx
  const config = plugin.store.configFor(project)
  const isMilestone = task.type === 'milestone'
  const source = progressSource(task, config)
  const ref = plugin.index.projectRef(project.filePath)
  const { statuses, priorities, priorityIcons, customFields } = config
  const grid = container.createDiv('pm-prop-grid')

  const { setProject } = ctx
  if (setProject) {
    renderPropRow(
      grid,
      t('common.project'),
      () => {
        const cell = createDiv('pm-prop-value')
        const options = plugin.index.projectRefs().map((ref) => ({ id: ref.path, label: ref.title, color: ref.color }))
        renderSelectControl({
          container: cell,
          value: project.filePath,
          options,
          placeholder: project.title,
          search: options.length > 8,
          searchPlaceholder: t('picker.pickProject'),
          width: 230,
          onChange: setProject
        })
        return cell
      },
      'folder'
    )
  }

  const inherited = (key: keyof ProgressRules, value: string): string =>
    t('progress.inherited', { value, source: ruleSource(plugin, project.filePath, key, true) })
  const fields: Record<TaskField, FormField> = {
    type: {
      filled: task.type !== 'task',
      render: (grid) => {
        renderPropRow(
          grid,
          t('taskForm.type'),
          () => {
            const cell = createDiv('pm-prop-value')
            renderSelectControl({
              container: cell,
              value: isKeyMilestone(task) ? KEY_MILESTONE : task.type,
              options: typeOptions(),
              onChange: (id) => {
                const wasMilestone = task.type === 'milestone'
                task.type = id === KEY_MILESTONE ? 'milestone' : (id as TaskType)
                task.keyMilestone = id === KEY_MILESTONE || undefined
                if (task.type === 'milestone' && !wasMilestone) {
                  task.start = ''
                  task.progress = 0
                }
                if (id !== 'subtask') ctx.setParentId(null)
                rerender()
              }
            })
            if (isKeyMilestone(task)) cell.createSpan({ cls: 'pm-modal-hint', text: t('plan.keyMilestoneHint') })
            return cell
          },
          'shapes'
        )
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
        }
      }
    },
    status: {
      filled: task.status !== getDefaultStatusId(statuses),
      render: (grid) => {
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
      }
    },
    start: {
      applies: !isMilestone,
      filled: !!task.start && task.start !== createdOn(task),
      render: (grid) => {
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
      }
    },
    priority: {
      filled: task.priority !== getDefaultPriorityId(priorities),
      render: (grid) => {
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
      }
    },
    due: {
      filled: !!task.due || !!task.completed,
      render: (grid) => {
        renderPropRow(
          grid,
          task.type === 'milestone' ? t('taskForm.date') : t('taskForm.due'),
          () => {
            const cell = createDiv('pm-prop-value')
            renderDateControl({
              container: cell,
              value: task.due,
              emptyLabel: inheritedDue(project, ctx.parentId) ?? t('taskForm.setDueDate'),
              hint: isTerminalStatus(task.status, statuses) ? null : dueHint(task.due, ctx.plugin.settings),
              onChange: (v) => {
                task.due = v
                rerender()
              }
            })
            return cell
          },
          'calendar-clock'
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
      }
    },
    assignees: {
      filled: task.assignees.length > 0,
      render: (grid) => {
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
      }
    },
    progress: {
      applies: !isMilestone,
      filled: source === 'own' && task.progress > 0,
      render: (grid) => {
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
    },
    mode: {
      applies: !isMilestone && (source === 'own' || source === 'by-date'),
      filled: task.progressMode !== undefined,
      render: (grid) => {
        renderMode(grid, ctx, config)
      }
    },
    links: {
      filled: task.dependencies.length > 0 || blocks.size > 0,
      render: (grid) => {
        renderLinks(grid, ctx)
      }
    },
    tags: {
      filled: task.tags.length > 0,
      render: (grid) => {
        renderPropRow(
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
      }
    },
    external: {
      filled: !!task.external,
      render: (grid) => {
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
      }
    },
    distribution: {
      applies: canDistribute(ctx),
      filled: ctx.targets.size > 0 || !!task.distributedFrom,
      render: (grid) => {
        renderDistribution(grid, ctx)
      }
    },
    weight: {
      filled: task.progressWeight !== undefined,
      render: (grid) => {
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
    },
    scale: {
      filled: task.progressScale !== undefined,
      render: (grid) => {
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
    },
    ceiling: {
      filled: task.progressCeiling !== undefined,
      render: (grid) => {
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
    },
    check: {
      applies: source === 'own' && !isMilestone,
      filled: task.checkEvery !== undefined || config.checkEvery > 0,
      render: (grid) => {
        renderPropRow(
          grid,
          t('progress.check'),
          () => {
            const cell = createDiv('pm-prop-value')
            renderRuleInput<number>({
              container: cell,
              value: task.checkEvery,
              inherited: inherited('checkEvery', checkText(config.checkEvery)),
              rule: RULE_TEXT.check,
              onChange: (value) => {
                task.checkEvery = value
                shownExtras.add('check')
                rerender()
              }
            })
            cell.createDiv({ cls: 'pm-modal-hint', text: t('progress.checkHint') })
            return cell
          },
          'bell'
        )
      }
    },
    thresholds: {
      applies: !!ref,
      filled: STATE_THRESHOLDS.some((key) => task[key] !== undefined),
      render: (grid) => {
        if (!ref) return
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
    },
    customFields: {
      applies: customFields.length > 0,
      filled: customFields.some((cf) => hasValue(task.customFields[cf.id])),
      render: (grid) => {
        renderCustomFields(grid, ctx, customFields)
      }
    }
  }

  const applies = (id: TaskField): boolean => fields[id].applies ?? true
  const shown = arrangeFields(
    config.taskLayout ?? DEFAULT_TASK_LAYOUT,
    (id) => fields[id].filled || shownExtras.has(id)
  ).filter(applies)
  const addable = [...TASK_FIELDS.filter((id) => applies(id) && !shown.includes(id)), ...ctx.hiddenModules].map(
    taskPart
  )
  const addCell = (): void => {
    if (!addable.length) return
    renderAddProperty(grid.createDiv('pm-prop-add-cell'), addable, (id) => {
      shownExtras.add(id)
      rerender()
    })
  }
  const customLast = shown.at(-1) === 'customFields'
  for (const id of shown) {
    if (id === 'customFields' && customLast) addCell()
    fields[id].render(grid)
  }
  if (!customLast) addCell()
}

function renderCustomFields(grid: HTMLElement, ctx: TaskFormFieldsContext, customFields: CustomFieldDef[]): void {
  const { task, project, plugin, rerender } = ctx
  const section = grid.createDiv('pm-modal-section')
  section.createEl('h4', { text: t('settings.customFields.name'), cls: 'pm-modal-section-title' })
  const own = section.createDiv('pm-prop-grid pm-prop-grid--dense')
  for (const cf of customFields) {
    const row = renderPropRow(own, cf.name, () => renderCustomFieldInput(cf, task, project, plugin, rerender))
    if (needsWholeRow(task.customFields[cf.id])) row.addClass('pm-prop-row--wide')
  }
}

/** What the task waits for next to what waits for it, always side by side. */
function renderLinks(grid: HTMLElement, ctx: TaskFormFieldsContext): void {
  const { task, project, plugin, blocks } = ctx
  const pair = grid.createDiv('pm-prop-grid pm-prop-row--wide')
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
    pair,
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
  depRow.addClass('pm-prop-row--link')

  const blocksRow = renderPropRow(
    pair,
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
  blocksRow.addClass('pm-prop-row--link')
}

/** Whether progress is typed in or follows the dates. */
function renderMode(container: HTMLElement, ctx: TaskFormFieldsContext, config: ResolvedProjectConfig): void {
  const { task, project, plugin, rerender } = ctx
  renderPropRow(
    container,
    t('progress.mode'),
    () => {
      const cell = createDiv('pm-prop-value')
      const labels = modeLabels()
      const source = ruleSource(plugin, project.filePath, 'progressMode', true)
      renderSelectControl({
        container: cell,
        value: task.progressMode ?? 'inherit',
        options: [
          { id: 'inherit', label: t('progress.inherited', { value: labels[config.progressMode], source }) },
          ...PROGRESS_MODES.map((id) => ({ id, label: labels[id] }))
        ],
        onChange: (id) => {
          const shown = shownProgress(task, config)
          const before = progressModeOf(task, config)
          task.progressMode = PROGRESS_MODES.find((known) => known === id)
          // Taken over by hand from where the dates had brought it.
          if (before === 'by-date' && progressModeOf(task, config) === 'manual') task.progress = shown
          rerender()
        }
      })
      if (progressModeOf(task, config) === 'by-date' && progressSource(task, config) === 'own') {
        cell.createDiv({ cls: 'pm-modal-hint', text: t('progress.needsDates') })
      }
      return cell
    },
    'calendar-clock'
  )
}

const canDistribute = ({ task, project, plugin: { index } }: TaskFormFieldsContext): boolean =>
  !!task.distributedFrom || index.descendantRefs(project.filePath).length > 0 || index.copiesOf(task.id).length > 0

/** Where a task was handed down from, and the sub-projects it is handed down to. */
function renderDistribution(grid: HTMLElement, ctx: TaskFormFieldsContext): void {
  const { task, project, plugin, targets, rerender } = ctx
  const { index } = plugin
  const titleOf = (path: string): string => index.projectRef(path)?.title ?? path

  const from = task.distributedFrom ? index.task(task.distributedFrom) : null
  if (from) {
    const row = renderPropRow(
      grid,
      t('distribution.from'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderDepRow(cell.createDiv('pm-prop-deps'), {
          id: from.id,
          title: from.projectPath ? `${from.title}  ·  ${titleOf(from.projectPath)}` : from.title,
          link: { path: from.path, open: () => ctx.openTask(from.path) },
          removeLabel: t('distribution.unlink'),
          onRemove: () => {
            task.distributedFrom = undefined
            rerender()
          }
        })
        return cell
      },
      'corner-left-up'
    )
    row.addClass('pm-prop-row--link', 'pm-prop-row--wide')
  }

  const copies = new Map(index.copiesOf(task.id).map((copy) => [copy.projectPath ?? '', copy]))
  const below = index.descendantRefs(project.filePath)
  if (!below.length && !copies.size) return
  const row = renderPropRow(
    grid,
    t('distribution.to'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderMultiSelect({
        container: cell,
        search: below.length > 8,
        placeholder: t('distribution.search'),
        addLabel: t('distribution.add'),
        addLabelMore: t('common.addAnother'),
        depsList: true,
        removeLabel: t('distribution.unlink'),
        labelFor: titleOf,
        linkFor: (path) => {
          const copy = copies.get(path)
          return copy ? { path: copy.path, open: () => ctx.openTask(copy.path) } : null
        },
        // Whoever has the task there, or will get it once it is handed down.
        peopleFor: (path) => {
          const copy = copies.get(path)
          const ref = index.projectRef(path)
          const people = copy ? copy.assignees : ref ? projectOwners(ref) : []
          return linkedRefs(plugin.app, people, path).map((person) => ({ ...person, onClick: undefined }))
        },
        selected: () => [...targets],
        options: () => below.map((ref) => ({ id: ref.path, label: ref.title, color: ref.color })),
        add: (path) => {
          targets.add(path)
          drawNotes()
        },
        remove: (path) => {
          targets.delete(path)
          drawNotes()
        }
      })
      const notes = cell.createDiv('pm-prop-predecessors')
      function drawNotes(): void {
        notes.empty()
        const names = (paths: string[]): string => paths.map(titleOf).join(t('milestone.separator'))
        const summary = index.copiesSummary(task.id)
        if (summary) {
          const { done, total, percent } = summary
          notes.createDiv({ text: t('distribution.summary', { done, total, percent }) })
        }
        const added = [...targets].filter((path) => !copies.has(path))
        if (added.length) notes.createDiv({ text: t('distribution.new', { names: names(added) }) })
        const removed = [...copies.keys()].filter((path) => !targets.has(path))
        if (removed.length) notes.createDiv({ text: t('distribution.removed', { names: names(removed) }) })
        if (copies.size) {
          const sync = notes.createEl('button', { cls: 'pm-plan-link', text: t('distribution.sync') })
          sync.addEventListener('click', () => ctx.syncCopies())
        }
      }
      drawNotes()
      return cell
    },
    'split'
  )
  row.addClass('pm-prop-row--link', 'pm-prop-row--wide')
}
