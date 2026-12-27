import type PMPlugin from '#main'
import {
  type FilterContext,
  type Quadrant,
  type Task,
  type TaskQuery,
  type ViewFields,
  QUADRANTS,
  duePatch,
  dueUrgency,
  effectiveDue,
  flattenTasks,
  formatDateShort,
  importantPriorities,
  isImportantQuadrant,
  isTerminalStatus,
  isUrgentQuadrant,
  locale,
  matchesQuery,
  priorityAcross,
  quadrantOf,
  shownFields,
  t,
  tasksAbove,
  tn
} from '@dotpm/core'
import {
  AvatarStack,
  barAsideText,
  openDatePicker,
  renderDueChip,
  renderMilestoneMark,
  renderPriorityBadge,
  renderProjectChip,
  renderTagChip,
  safeAsync
} from '@dotpm/ui'
import { personKeyer, type ProjectScope } from '#store'
import { openTaskModal } from '#ui/ModalFactory'
import { buildTaskContextMenu } from '#ui/TaskContextMenu'
import { PluginMenu } from '#ui/PluginMenu'
import { clickTarget } from './PMViewRouter'
import { linkedRefs } from './linkedRefs'
import type { SubView } from './SubView'
import { editTask } from './taskEdits'

interface Placed {
  task: Task
  quadrant: Quadrant
  /** The date it goes by, its own or one from the task above. */
  due: string
}

/**
 * The open tasks by importance, which their priority decides, and urgency, which their due date
 * does. Dragging across the line between important and not sets the priority. Urgency can't be
 * dragged: that would change a deadline without saying so.
 */
export class MatrixView implements SubView {
  private filterContext!: FilterContext
  private above!: ReadonlyMap<string, Task>
  private dragged: Placed | null = null
  private root: HTMLElement | null = null
  private shown: string[] = []

  constructor(
    private container: HTMLElement,
    private scope: ProjectScope,
    private plugin: PMPlugin,
    private onRefresh: () => Promise<void>,
    private query: TaskQuery,
    private fields: ViewFields
  ) {}

  render(): void {
    const scrolls = new Map(
      [...this.container.querySelectorAll<HTMLElement>('.pm-matrix-cards')].map((el) => [
        el.dataset.quadrant,
        el.scrollTop
      ])
    )
    this.container.empty()
    this.filterContext = this.scope.filterContext(personKeyer(this.plugin.app))
    this.above = tasksAbove(this.scope.tasks())
    this.shown = shownFields(this.fields, 'matrix', this.scope.fieldCatalog())
    const root = this.container.createDiv('pm-matrix')
    this.root = root
    const { settings } = this.plugin
    const rules = root.createDiv('pm-matrix-rules')
    const names = importantPriorities(this.scope.config.priorities, settings.importantRanks).map(({ label }) => label)
    rules.createSpan({ text: t('matrix.importantRule', { names: new Intl.ListFormat(locale()).format(names) }) })
    rules.createSpan({ text: tn('matrix.urgentRule', settings.urgentDays) })
    rules.createSpan({ text: t('matrix.dragHint') })

    const placed = this.placedTasks()
    const grid = root.createDiv('pm-matrix-grid')
    for (const quadrant of QUADRANTS) {
      const cards = this.renderQuadrant(
        grid,
        quadrant,
        placed.filter((entry) => entry.quadrant === quadrant)
      )
      cards.scrollTop = scrolls.get(quadrant) ?? 0
    }
  }

  private placedTasks(): Placed[] {
    const placed = flattenTasks(this.scope.tasks()).flatMap(({ task }): Placed[] => {
      const { statuses, priorities } = this.scope.configOf(task.id)
      if (isTerminalStatus(task.status, statuses) || !matchesQuery(task, this.query, this.filterContext)) return []
      const due = effectiveDue(task, this.above)
      return [{ task, due, quadrant: quadrantOf(task, due, priorities, this.plugin.settings) }]
    })
    const ranks = new Map(this.scope.config.priorities.map(({ id }, rank) => [id, rank]))
    const rank = ({ task }: Placed): number => ranks.get(task.priority) ?? ranks.size
    return placed.sort(
      (a, b) =>
        (a.due || '9').localeCompare(b.due || '9') ||
        rank(a) - rank(b) ||
        a.task.title.localeCompare(b.task.title, undefined, { numeric: true })
    )
  }

  private renderQuadrant(grid: HTMLElement, quadrant: Quadrant, placed: Placed[]): HTMLElement {
    const box = grid.createDiv(`pm-matrix-box pm-matrix-box--${quadrant}`)
    box.dataset.quadrant = quadrant
    const head = box.createDiv('pm-matrix-head')
    head.createSpan({ cls: 'pm-matrix-title', text: t(`matrix.${quadrant}`) })
    const important = t(isImportantQuadrant(quadrant) ? 'matrix.important' : 'matrix.notImportant')
    const urgent = t(isUrgentQuadrant(quadrant) ? 'matrix.urgent' : 'matrix.notUrgent')
    head.createSpan({ cls: 'pm-matrix-axis', text: `${important} · ${urgent}` })
    head.createSpan({ cls: 'pm-kanban-col-count', text: String(placed.length) })
    const cards = box.createDiv('pm-matrix-cards')
    cards.dataset.quadrant = quadrant
    for (const entry of placed) this.renderCard(cards, entry)
    if (!placed.length) cards.createDiv({ cls: 'pm-matrix-empty', text: t('matrix.empty') })

    const takes = (): boolean => !!this.dragged && this.canMove(this.dragged, quadrant)
    box.addEventListener('dragover', (e) => {
      if (!takes()) return
      e.preventDefault()
      box.addClass('pm-kanban-drop-target')
    })
    box.addEventListener('dragleave', (e) => {
      if (!box.contains(e.relatedTarget as Node | null)) box.removeClass('pm-kanban-drop-target')
    })
    box.addEventListener(
      'drop',
      safeAsync(async (e: DragEvent) => {
        box.removeClass('pm-kanban-drop-target')
        const { dragged } = this
        if (!dragged || !takes()) return
        e.preventDefault()
        this.dragged = null
        await this.moveTo(dragged.task, quadrant)
      })
    )
    return cards
  }

  /** Only across the line between important and not, and only where there is a priority to take. */
  private canMove({ task, quadrant }: Placed, to: Quadrant): boolean {
    return (
      isUrgentQuadrant(quadrant) === isUrgentQuadrant(to) &&
      isImportantQuadrant(quadrant) !== isImportantQuadrant(to) &&
      this.priorityFor(task, to) !== null
    )
  }

  private priorityFor(task: Task, to: Quadrant): string | null {
    const { priorities } = this.scope.configOf(task.id)
    return priorityAcross(priorities, this.plugin.settings.importantRanks, isImportantQuadrant(to))
  }

  private async moveTo(task: Task, to: Quadrant): Promise<void> {
    const priority = this.priorityFor(task, to)
    if (priority !== null) await this.edit(task, { priority })
  }

  private async edit(task: Task, patch: Partial<Pick<Task, 'start' | 'due' | 'priority'>>): Promise<void> {
    const owner = this.scope.projectOf(task.id)
    if (owner) await editTask(this.plugin, owner, task, patch, this.onRefresh)
  }

  private renderCard(parent: HTMLElement, placed: Placed): void {
    const { task } = placed
    const owner = this.scope.projectOf(task.id)
    if (!owner) return
    const config = this.scope.configOf(task.id)
    const card = parent.createDiv({ cls: 'pm-matrix-card', attr: { role: 'button', tabindex: '0' } })
    card.dataset.taskId = task.id
    card.draggable = true
    const title = card.createDiv('pm-matrix-card-title')
    if (task.type === 'milestone') renderMilestoneMark(title, task)
    title.createSpan({ text: task.title })
    const parentTask = this.above.get(task.id)
    if (parentTask) title.createSpan({ cls: 'pm-matrix-card-parent', text: parentTask.title })

    const foot = card.createDiv('pm-matrix-card-foot')
    const quiet = (el: HTMLElement): void => el.addEventListener('click', (e) => e.stopPropagation())
    const draw: Record<string, () => void> = {
      priority: () =>
        quiet(
          renderPriorityBadge(
            foot,
            task,
            config.priorities,
            config.priorityIcons,
            safeAsync((priority: string) => this.edit(task, { priority }))
          )
        ),
      due: () => quiet(this.renderDue(foot, placed)),
      project: () =>
        renderProjectChip(foot, {
          title: owner.title,
          color: owner.color,
          onClick: safeAsync((e: MouseEvent) => this.plugin.router.openProjectLink(owner.filePath, clickTarget(e)))
        }),
      assignees: () =>
        new AvatarStack(foot)
          .setPeople(linkedRefs(this.plugin.app, task.assignees, task.filePath ?? ''))
          .setMax(3)
          .setSize('sm'),
      tags: () => {
        for (const tag of task.tags) renderTagChip(foot, tag, this.plugin.settings.showTagColors)
      }
    }
    const { customFields } = this.scope.fieldCatalog()
    for (const id of this.shown) {
      if (id === 'title') continue
      if (draw[id]) {
        draw[id]()
        continue
      }
      const text = barAsideText(task, [id], {
        statuses: config.statuses,
        priorities: config.priorities,
        customFields,
        progressOf: () => this.scope.progressOf(task.id)
      })
      if (text) foot.createSpan({ cls: 'pm-matrix-card-text', text })
    }

    const open = (): void => openTaskModal(this.plugin, owner, { task, onSave: () => this.onRefresh() })
    card.addEventListener('click', open)
    card.addEventListener('keydown', (e) => {
      if (e.target !== card || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      open()
    })
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      const menu = new PluginMenu()
      buildTaskContextMenu(menu, task, { plugin: this.plugin, project: owner, onRefresh: this.onRefresh })
      menu.showAtMouseEvent(e)
    })
    card.addEventListener('dragstart', (e) => {
      this.dragged = placed
      e.dataTransfer?.setData('text/plain', task.id)
      window.setTimeout(() => {
        card.addClass('pm-dragging')
        for (const box of this.boxes()) {
          const to = box.dataset.quadrant as Quadrant
          box.toggleClass('pm-matrix-box--closed', to !== placed.quadrant && !this.canMove(placed, to))
        }
      }, 0)
    })
    card.addEventListener('dragend', () => {
      this.dragged = null
      card.removeClass('pm-dragging')
      for (const box of this.boxes()) box.removeClass('pm-matrix-box--closed')
    })
  }

  private boxes(): HTMLElement[] {
    return [...(this.root?.querySelectorAll<HTMLElement>('.pm-matrix-box') ?? [])]
  }

  private renderDue(parent: HTMLElement, { task, due }: Placed): HTMLElement {
    const { statuses } = this.scope.configOf(task.id)
    const own = task.due ? formatDateShort(task.due) : ''
    const label = own || (due ? t('taskForm.inheritedDue', { date: formatDateShort(due) }) : t('taskForm.setDate'))
    const chip = renderDueChip(parent, label, task.due ? dueUrgency(task, statuses) : 'normal', 'sm')
    if (!task.due) chip.setColor('var(--text-faint)')
    chip.onClick(() =>
      openDatePicker({
        anchor: chip.el,
        value: task.due,
        clearable: true,
        onPick: safeAsync((value: string) => this.edit(task, value ? duePatch(task, value) : { due: '' }))
      })
    )
    return chip.el
  }
}
