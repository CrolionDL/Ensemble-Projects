import type PMPlugin from '#main'
import { openWorkCalendar } from '#modals/WorkCalendarModal'
import {
  type CalendarColor,
  type CalendarEntry,
  type CalendarFrame,
  type CalendarGrid,
  type CalendarScale,
  type CalendarSegment,
  type FilterContext,
  type NonWorkingDays,
  type Task,
  type TaskQuery,
  type Temporal,
  type ViewFields,
  CALENDAR_COLORS,
  CALENDAR_SCALES,
  calendarEntry,
  calendarFrame,
  calendarWeeks,
  duePatch,
  dueUrgency,
  effectiveDue,
  fitWeek,
  flattenTasks,
  formatDateLong,
  formatDateRange,
  formatMonth,
  getPriorityConfig,
  getStatusConfig,
  gridSize,
  isMilestoneLine,
  isQueryActive,
  isTerminalStatus,
  matchesQuery,
  mondayOf,
  parsePlainDate,
  sameValue,
  shownFields,
  spreadColors,
  t,
  tasksAbove,
  tn,
  today,
  weekdayNames,
  weekSegments,
  workCalendar,
  workDayText
} from '@dotpm/core'
import {
  ChipButton,
  IconButton,
  PARENT_MILESTONE,
  Popover,
  barAsideText,
  nonWorkingDay,
  renderMilestoneMark,
  renderStatusDot,
  safeAsync,
  setTooltip,
  showMenuBelow
} from '@dotpm/ui'
import { personKeyer, type ProjectScope } from '#store'
import { openTaskModal } from '#ui/ModalFactory'
import { buildTaskContextMenu } from '#ui/TaskContextMenu'
import { PluginMenu } from '#ui/PluginMenu'
import { renderGridInputs } from '#ui/gridInputs'
import {
  MILESTONE_ROWS,
  type MilestoneShow,
  describeMilestone,
  isDivider,
  markParents,
  parentMilestones
} from './milestones'
import { pageBySwipe } from './swipePages'
import type { SubView, ViewOption } from './SubView'
import { editTask } from './taskEdits'

/** Heights in px at 100%, as calendar.css has them. */
const LANE = 24
const DAY_HEAD = 28
const MIN_LANES = 3

/** The same where several months share the page: what a month has above its weeks, a day's number, a task. */
const BLOCK = { gap: 10, head: 40, day: 17, lane: 16 }
/** Without the room for names, tasks are bars that only show their length and color. */
const SLIM = { day: 17, lane: 5 }

/** How the weeks of a month are drawn: as names or as slim bars, and how many above each other. */
interface Rows {
  slim: boolean
  lanes: number
}

/** A single week scrolls instead of leaving anything out. */
const ALL_LANES = 1000

/**
 * What tasks are told apart by. The theme's own colors, so they suit light and dark; red is
 * left out, as everywhere it means late.
 */
const TASK_COLORS = [
  'var(--color-blue)',
  'var(--color-orange)',
  'var(--color-green)',
  'var(--color-purple)',
  'var(--color-cyan)',
  'var(--color-pink)',
  'var(--color-yellow)',
  'color-mix(in srgb, var(--color-blue) 50%, var(--color-green))',
  'color-mix(in srgb, var(--color-orange) 45%, var(--text-muted))'
]

/** The days left out of the calendar, the same as the timeline leaves out. */
export interface HiddenDays {
  days: NonWorkingDays
  /** Opens the choice under a button. */
  open: (anchor: HTMLElement) => void
  /** Brings every day back. */
  showAll: () => void
}

/** Which way the calendar moves on: sideways or up and down, a page or, over several months, a row. */
interface Turn {
  by: 1 | -1
  across: boolean
}

const TURN_MS = 260

interface Drag {
  task: Task
  /** The day of the bar the pointer took hold of; null for a task without a date. */
  grabbed: Temporal.PlainDate | null
}

/**
 * The tasks in scope on the days they are due. Dragging one to another day sets its due date;
 * with whole durations showing, a bar moves as a whole.
 */
export class CalendarView implements SubView {
  private weeksEl: HTMLElement | null = null
  private resize: ResizeObserver | null = null
  private rows: Rows = { slim: false, lanes: MIN_LANES }
  private shown: string[] = []
  private undated = 0
  /** The milestones that divide the days, by the date they are drawn on. */
  private dividers = new Map<string, Task[]>()
  private drag: Drag | null = null
  private dayList: Popover | null = null
  private filterContext!: FilterContext
  private colors = new Map<string, number>()
  private endSwipes: (() => void) | null = null
  private isHidden: ((day: Temporal.PlainDate) => boolean) | undefined

  constructor(
    private container: HTMLElement,
    private scope: ProjectScope,
    private plugin: PMPlugin,
    private onRefresh: () => Promise<void>,
    private query: TaskQuery,
    private fields: ViewFields,
    private onAdd: (defaults: Partial<Task>) => void,
    /** After each drawing, for the header that holds the controls. */
    private onDrawn: () => void,
    /** A day within the month or week shown. */
    private date: Temporal.PlainDate = today(),
    private hiding: HiddenDays | null = null,
    private milestones: MilestoneShow = MILESTONE_ROWS
  ) {}

  getDate(): Temporal.PlainDate {
    return this.date
  }

  destroy(): void {
    this.endSwipes?.()
    this.endSwipes = null
    this.release()
  }

  private release(): void {
    this.resize?.disconnect()
    this.resize = null
    this.dayList?.close()
    this.dayList = null
  }

  render(turn?: Turn): void {
    const { settings } = this.plugin
    const left = this.weeksEl
    const scrollTop = left?.scrollTop ?? 0
    this.release()
    this.container.empty()
    this.endSwipes ??= pageBySwipe(this.container, (by, across) => {
      if (!this.drag) this.page({ by, across })
    })
    this.isHidden = this.hiding ? nonWorkingDay(this.hiding.days, workCalendar(settings).exceptions()) : undefined
    this.filterContext = this.scope.filterContext(personKeyer(this.plugin.app))
    const root = this.container.createDiv('pm-calendar')
    const tasks = this.shownTasks()
    const above = tasksAbove(this.scope.tasks())
    const undated = tasks.filter(
      (task) => !this.isClosed(task) && !effectiveDue(task, above) && this.scope.taskById(task.id)
    )
    this.undated = undated.length
    this.shown = shownFields(this.fields, 'calendar', this.scope.fieldCatalog())

    const main = root.createDiv('pm-calendar-main')
    this.lightWholeTasks(main)
    const entry = (task: Task): CalendarEntry | null => calendarEntry(task, settings.calendarSpans)
    const entries = tasks.map(entry).filter((one) => one !== null)
    // From every task in scope, so that a filter doesn't recolor what it leaves.
    const all = flattenTasks(this.scope.tasks()).map((flat) => entry(flat.task))
    this.colors = spreadColors(
      all.filter((one) => one !== null),
      TASK_COLORS.length
    )
    if (settings.calendarScale === 'months') {
      const months = main.createDiv('pm-calendar-stage').createDiv('pm-calendar-months')
      this.weeksEl = months
      if (undated.length && settings.calendarUndated) this.renderUndated(main, undated)
      const shown = this.renderMonths(months, entries)
      this.renderLeftOut(root, entries, shown)
      months.scrollTop = scrollTop
      if (turn && left) slide(left, months, turn, scrollTop)
      this.onDrawn()
      return
    }
    const grid = main.createDiv('pm-calendar-grid')
    const everyWeek = calendarWeeks(this.date, settings.calendarScale)
    const frame = calendarFrame(everyWeek, this.isHidden)
    const { weeks } = frame
    this.renderWeekdays(grid, frame)
    const weeksEl = grid.createDiv('pm-calendar-stage').createDiv('pm-calendar-weeks')
    weeksEl.toggleClass('pm-calendar-weeks--week', settings.calendarScale === 'week')
    this.weeksEl = weeksEl

    const month = settings.calendarScale === 'month' ? this.date : undefined
    const draw = (): void => {
      weeksEl.empty()
      for (const monday of weeks) this.renderWeek(weeksEl, monday, entries, frame, month)
    }
    if (undated.length && settings.calendarUndated) this.renderUndated(main, undated)
    this.renderLeftOut(root, entries, [{ all: everyWeek, frame }])
    this.rows = { slim: false, lanes: this.lanesFor(weeks.length) }
    draw()
    weeksEl.scrollTop = scrollTop
    if (turn && left) slide(left, weeksEl, turn, scrollTop)
    this.onDrawn()
    if (settings.calendarScale === 'week') return
    this.resize = new ResizeObserver(() => {
      const lanes = this.lanesFor(weeks.length)
      // Not while a task is held: the drag would lose the element it started on.
      if (lanes === this.rows.lanes || this.drag) return
      this.rows = { slim: false, lanes }
      draw()
    })
    this.resize.observe(weeksEl)
  }

  /** The tasks the filter leaves, with the milestones among them that divide the days kept apart. */
  private shownTasks(): Task[] {
    const { scope, query, milestones } = this
    const { showArchived } = query.filter
    const divides = isDivider(scope, milestones)
    const shown: Task[] = []
    const lines: Task[] = []
    for (const project of scope.projects) {
      const all = flattenTasks(project.tasks).map((flat) => flat.task)
      const isLine = (task: Task): boolean => isMilestoneLine(task, showArchived) && divides(task)
      const found = all.filter((task) => !isLine(task) && matchesQuery(task, query, this.filterContext))
      shown.push(...found)
      // A filter picks tasks and leaves the lines, but for those of a project none of whose tasks it found.
      if (found.length || !isQueryActive(query)) lines.push(...all.filter(isLine))
    }
    const above = parentMilestones(scope, milestones, query, this.filterContext)
    if (shown.length || !isQueryActive(query)) lines.push(...above.lines.map(({ task }) => task))
    this.dividers.clear()
    for (const line of lines) {
      const day = parsePlainDate(line.due)?.toString()
      if (day) this.dividers.set(day, [...(this.dividers.get(day) ?? []), line])
    }
    return [...shown, ...above.listed.map(({ task }) => task)]
  }

  private renderWeekdays(parent: HTMLElement, { columns }: CalendarFrame): void {
    const names = parent.createDiv('pm-calendar-weekdays')
    const all = weekdayNames()
    parent.style.setProperty('--pm-calendar-days', String(columns.length))
    for (const column of columns) names.createSpan({ text: all[column] })
  }

  /** Says how many tasks lie on nothing but hidden days, so that none goes missing unseen. */
  private renderLeftOut(root: HTMLElement, entries: CalendarEntry[], pages: Page[]): void {
    const { isHidden, hiding } = this
    if (!isHidden || !hiding) return
    const linesIn = (monday: Temporal.PlainDate, frame?: CalendarFrame): Task[] =>
      (frame?.columns ?? [0, 1, 2, 3, 4, 5, 6])
        .map((column) => monday.add({ days: column }))
        .filter((day) => !frame || !this.isBlank(day, frame))
        .flatMap((day) => this.dividers.get(day.toString()) ?? [])
    const ids = (weeks: Temporal.PlainDate[], frame?: CalendarFrame): string[] =>
      weeks.flatMap((monday) => [
        ...this.segments(entries, monday, frame).map((segment) => segment.task.id),
        ...linesIn(monday, frame).map((task) => task.id)
      ])
    const drawn = new Set(pages.flatMap(({ frame }) => ids(frame.weeks, frame)))
    const missing = new Set(pages.flatMap(({ all }) => ids(all)).filter((id) => !drawn.has(id)))
    if (!missing.size) return
    const note = root.createDiv('pm-calendar-left-out')
    note.createSpan({ text: tn('calendar.leftOut', missing.size) })
    const show = note.createEl('button', { cls: 'pm-plan-link', text: t('calendar.showAllDays') })
    show.addEventListener('click', () => hiding.showAll())
  }

  private segments(entries: CalendarEntry[], monday: Temporal.PlainDate, frame?: CalendarFrame): CalendarSegment[] {
    if (!frame) return weekSegments(entries, monday)
    return weekSegments(entries, monday, frame.columns, (column) => !this.isBlank(monday.add({ days: column }), frame))
  }

  /** A hidden day that has a cell all the same, because of the days beside it. */
  private isBlank(day: Temporal.PlainDate, { columns }: CalendarFrame): boolean {
    // With all columns there because nothing else would be, the days are shown as they are.
    return !!this.isHidden?.(day) && !(columns.length === 7 && this.allHidden(day))
  }

  private allHidden(day: Temporal.PlainDate): boolean {
    const monday = mondayOf(day)
    return Array.from({ length: 7 }, (_, i) => monday.add({ days: i })).every((one) => this.isHidden?.(one))
  }

  /** One block per month. The blocks share out the page between them, so all of them are in view at once. */
  private renderMonths(parent: HTMLElement, entries: CalendarEntry[]): Page[] {
    const { columns, rows, months } = gridSize(this.plugin.settings.calendarGrid)
    parent.style.setProperty('--pm-calendar-columns', String(columns))
    parent.style.setProperty('--pm-calendar-rows', String(rows))
    const first = this.date.with({ day: 1 })
    const shown = Array.from({ length: months }, (_, i) => first.add({ months: i }))
    // Every block goes by the month with the most weeks, so that all of them look alike.
    const pages = shown.map((month) => {
      const all = calendarWeeks(month, 'month')
      return { all, frame: calendarFrame(all, this.isHidden) }
    })
    const weeks = Math.max(...pages.map(({ frame }) => frame.weeks.length))
    const draw = (): void => {
      this.rows = this.blockRows(rows, weeks)
      parent.empty()
      shown.forEach((month, i) => this.renderMonth(parent, month, entries, pages[i].frame))
    }
    draw()
    this.resize = new ResizeObserver(() => {
      if (!this.drag && !sameValue(this.blockRows(rows, weeks), this.rows)) draw()
    })
    this.resize.observe(parent)
    return pages
  }

  private renderMonth(
    parent: HTMLElement,
    month: Temporal.PlainDate,
    entries: CalendarEntry[],
    frame: CalendarFrame
  ): void {
    const block = parent.createDiv('pm-calendar-month')
    const title = block.createEl('button', { cls: 'pm-calendar-month-title', text: formatMonth(month) })
    title.addEventListener('click', () => {
      this.date = month
      this.setScale('month')
    })
    this.renderWeekdays(block, frame)
    block.toggleClass('pm-calendar-month--slim', this.rows.slim)
    for (const monday of frame.weeks) this.renderWeek(block, monday, entries, frame, month)
  }

  /** What fits into a week of one of `rows` blocks above each other. */
  private blockRows(rows: number, weeks: number): Rows {
    const height = (this.weeksEl?.clientHeight ?? 0) / (this.plugin.settings.uiScale / 100)
    if (!height) return { slim: false, lanes: MIN_LANES }
    const week = ((height - BLOCK.gap * (rows - 1)) / rows - BLOCK.head) / weeks
    const lanes = Math.floor((week - BLOCK.day) / BLOCK.lane)
    if (lanes >= 2) return { slim: false, lanes }
    return { slim: true, lanes: Math.max(Math.floor((week - SLIM.day) / SLIM.lane), 1) }
  }

  /** A task that runs over a week's end is drawn in parts; pointing at one lights them all. */
  private lightWholeTasks(root: HTMLElement): void {
    const light = (target: EventTarget | null): void => {
      const id = (target as HTMLElement | null)?.closest?.<HTMLElement>('.pm-calendar-task')?.dataset.taskId
      for (const el of root.querySelectorAll<HTMLElement>('.pm-calendar-task')) {
        el.toggleClass('pm-calendar-task--lit', id !== undefined && el.dataset.taskId === id)
      }
    }
    root.addEventListener('mouseover', (e) => light(e.target))
    root.addEventListener('mouseleave', () => light(null))
    root.addEventListener('focusin', (e) => light(e.target))
    root.addEventListener('focusout', () => light(null))
  }

  private colorOf(task: Task): string {
    if (task.type === 'milestone' && this.scope.isParents(task.id)) return 'var(--pm-milestone-parent)'
    const { statuses, priorities } = this.scope.configOf(task.id)
    switch (this.plugin.settings.calendarColor) {
      case 'project':
        return this.scope.projectOf(task.id)?.color ?? ''
      case 'status':
        return getStatusConfig(statuses, task.status)?.color ?? ''
      case 'priority':
        return getPriorityConfig(priorities, task.priority)?.color ?? ''
      default:
        return TASK_COLORS[this.colors.get(task.id) ?? 0]
    }
  }

  private openGrids(anchor: HTMLElement): void {
    const { settings } = this.plugin
    // The calendar redraws its button with every number typed, so the panel hangs on what stays.
    const pop = new Popover({ anchor, width: 244 })
    pop.contentEl.addClass('pm-calendar-pop')
    pop.contentEl.createDiv({ cls: 'pm-calendar-tray-title', text: t('settings.calendarGrid.name') })
    renderGridInputs(pop.contentEl, settings.calendarGrid, (grid) => {
      settings.calendarGrid = grid
      this.keep()
    })
    pop.open()
  }

  private openColors(anchor: HTMLElement): void {
    const { settings } = this.plugin
    const menu = new PluginMenu()
    for (const color of CALENDAR_COLORS) {
      menu.addItem((item) =>
        item
          .setTitle(colorLabel(color))
          .setChecked(color === settings.calendarColor)
          .onClick(() => {
            settings.calendarColor = color
            this.keep()
          })
      )
    }
    showMenuBelow(menu, anchor)
  }

  /** As many rows as fit without scrolling, and never fewer than make a month worth reading. */
  private lanesFor(weeks: number): number {
    if (this.plugin.settings.calendarScale === 'week') return ALL_LANES
    const scale = this.plugin.settings.uiScale / 100
    const height = (this.weeksEl?.clientHeight ?? 0) / weeks / scale
    return Math.max(Math.floor((height - DAY_HEAD) / LANE), MIN_LANES)
  }

  private isClosed(task: Task): boolean {
    return isTerminalStatus(task.status, this.scope.configOf(task.id).statuses)
  }

  /** On or back by what the page shows: a week, a month, or several, of which a swipe up or down moves one row. */
  private page(turn: Turn): void {
    const { calendarScale, calendarGrid } = this.plugin.settings
    const { months, columns } = gridSize(calendarGrid)
    const step = calendarScale === 'months' ? (turn.across ? months : columns) : 1
    this.date = this.date.add(calendarScale === 'week' ? { weeks: turn.by } : { months: turn.by * step })
    this.render(turn)
  }

  /** What pages through the calendar and sets how much of it shows. */
  renderNav(bar: HTMLElement): void {
    const { settings } = this.plugin
    const { calendarScale } = settings
    const week = calendarScale === 'week'
    const go = (date: Temporal.PlainDate): void => {
      this.date = date
      this.render()
    }
    const months = calendarScale === 'months' ? gridSize(settings.calendarGrid).months : 1
    const step = (by: 1 | -1): void => this.page({ by, across: true })
    const several = (key: 'calendar.previousMonths' | 'calendar.nextMonths'): string => t(key, { count: months })
    new IconButton(bar)
      .setIcon('chevron-left')
      .setTooltip(
        months > 1 ? several('calendar.previousMonths') : t(week ? 'calendar.previousWeek' : 'calendar.previousMonth')
      )
      .onClick(() => step(-1))
    const titled = (date: Temporal.PlainDate): [string, string] => {
      const from = week ? mondayOf(date) : date.with({ day: 1 })
      const range = week
        ? formatDateRange(from, from.add({ days: 6 }))
        : formatMonth(from) + (months > 1 ? ` – ${formatMonth(from.add({ months: months - 1 }))}` : '')
      const [start = range] = range.split(/\s*[–～]/)
      return [start, range.slice(start.length)]
    }
    const title = bar.createSpan('pm-calendar-title')
    const [start, end] = titled(this.date)
    const text = title.createSpan({ text: start })
    if (end) text.createSpan({ cls: 'pm-calendar-title-end', text: end })
    // As wide as the widest of a year, so that paging never moves the buttons beside it.
    const year = this.date.with({ month: 1, day: 1 })
    const pages = Array.from({ length: week ? 52 : 12 }, (_, at) =>
      titled(year.add(week ? { weeks: at } : { months: at }))
    )
    const widest = pages.sort((a, b) => b.join('').length - a.join('').length).slice(0, 12)
    for (const [from, to] of widest) {
      const size = title.createSpan({
        cls: 'pm-calendar-title-size',
        attr: { 'data-text': from, 'aria-hidden': 'true' }
      })
      if (to) size.createSpan({ cls: 'pm-calendar-title-end', attr: { 'data-text': to } })
    }
    new IconButton(bar)
      .setIcon('chevron-right')
      .setTooltip(months > 1 ? several('calendar.nextMonths') : t(week ? 'calendar.nextWeek' : 'calendar.nextMonth'))
      .onClick(() => step(1))
    new ChipButton(bar).setLabel(t('dates.today')).onClick(() => {
      go(today())
      this.showToday()
    })
    const scales = bar.createDiv('pm-calendar-scales')
    for (const scale of CALENDAR_SCALES) {
      const active = scale === calendarScale
      const button = new ChipButton(scales).setLabel(scaleLabel(scale)).setActive(active)
      if (scale === 'months') button.setChevron(active).setTooltip(gridLabel(settings.calendarGrid))
      // Pressed again, it offers the other layouts of the page.
      button.onClick(() => (active && scale === 'months' ? this.openGrids(button.el) : this.setScale(scale)))
      button.el.setAttribute('aria-pressed', String(active))
    }
  }

  options(): ViewOption[] {
    const { settings } = this.plugin
    const toggle = (key: 'calendarSpans' | 'calendarUndated') => ({
      on: settings[key],
      run: (): void => {
        settings[key] = !settings[key]
        this.keep()
      }
    })
    const options: ViewOption[] = [
      {
        id: 'workdays',
        icon: 'calendar-cog',
        label: t('workdays.calendar'),
        chip: 'icon',
        run: () => openWorkCalendar(this.plugin, this.date.year)
      },
      {
        id: 'colors',
        icon: 'palette',
        label: t('calendar.colors'),
        value: colorLabel(settings.calendarColor),
        chip: 'icon',
        run: (anchor) => this.openColors(anchor)
      },
      ...(this.hiding
        ? [
            {
              id: 'days',
              icon: 'calendar-minus',
              label: t('timeline.nonWorkingDays'),
              chip: 'icon' as const,
              on: !!this.hiding.days.weekends || !!this.hiding.days.holidays,
              run: this.hiding.open
            }
          ]
        : []),
      { id: 'spans', icon: 'move-horizontal', label: t('calendar.spans'), chip: 'icon', ...toggle('calendarSpans') }
    ]
    if (this.undated) {
      options.push({
        id: 'undated',
        icon: 'calendar-off',
        label: t('calendar.undated'),
        chip: 'label',
        badge: this.undated,
        ...toggle('calendarUndated')
      })
    }
    return options
  }

  /** Brings today into view and blinks it twice while all else fades, so pressing the button always tells. */
  private showToday(): void {
    const { weeksEl } = this
    const cell = weeksEl?.querySelector<HTMLElement>('.pm-calendar-day--today')
    if (!weeksEl || !cell) return
    cell.scrollIntoView({ block: 'nearest' })
    weeksEl.addClass('pm-calendar-finding')
    cell.addEventListener('animationend', (e) => {
      if (e.target === cell) weeksEl.removeClass('pm-calendar-finding')
    })
  }

  private setScale(scale: CalendarScale): void {
    if (scale === this.plugin.settings.calendarScale) return
    this.plugin.settings.calendarScale = scale
    this.keep()
  }

  private keep(): void {
    void this.plugin.saveSettings()
    this.render()
  }

  /** With `month`, the days of other months step back. */
  private renderWeek(
    parent: HTMLElement,
    monday: Temporal.PlainDate,
    entries: CalendarEntry[],
    frame: CalendarFrame,
    month?: Temporal.PlainDate
  ): void {
    const week = parent.createDiv('pm-calendar-week')
    const segments = this.segments(entries, monday, frame)
    const { columns } = frame
    const { slim, lanes } = this.rows
    // Slim bars leave no line for the count of what is left out, which goes beside the day's number.
    const { shown, hidden } = fitWeek(segments, lanes, !slim)
    const used = Math.max(0, ...shown.map((segment) => segment.lane + 1))
    const rows = hidden.some(Boolean) ? lanes : used
    week.style.setProperty('--pm-calendar-lanes', String(Math.max(rows, 1)))
    const dayAt = (column: number): Temporal.PlainDate => monday.add({ days: columns[column] })
    const cells = columns.map((_, column) => {
      const day = dayAt(column)
      if (!this.isBlank(day, frame)) {
        return this.renderDay(week, day, column, segments, hidden[column], !!month && day.month !== month.month)
      }
      const blank = week.createDiv('pm-calendar-day pm-calendar-day--blank')
      blank.style.gridColumn = String(column + 1)
      setTooltip(blank, t('calendar.hiddenDay', { date: formatDateLong(day.toString()) }))
      return null
    })
    for (const segment of shown) {
      const chip = this.renderTask(week, segment.task)
      chip.style.gridColumn = `${segment.column + 1} / span ${segment.days}`
      chip.style.gridRow = String(segment.lane + 2)
      const now = columns.indexOf(monday.until(today(), { largestUnit: 'day' }).days)
      chip.toggleClass('pm-calendar-task--now', now >= segment.column && now < segment.column + segment.days)
      chip.toggleClass('pm-calendar-task--before', segment.before)
      chip.toggleClass('pm-calendar-task--after', segment.after)
      // One of the project above is here to be seen; its own project is where it is moved.
      if (this.scope.taskById(segment.task.id)) {
        this.makeDraggable(chip, segment.task, (e) => dayAt(this.columnAt(week, e, columns.length)))
      }
    }
    const compact = this.plugin.settings.calendarScale === 'months'
    hidden.forEach((count, column) => {
      if (!count || slim) return
      const more = week.createEl('button', {
        cls: 'pm-calendar-more',
        text: compact ? `+${count}` : tn('calendar.more', count)
      })
      if (compact) setTooltip(more, tn('calendar.more', count))
      more.style.gridColumn = String(column + 1)
      more.style.gridRow = String(lanes + 1)
      more.addEventListener('click', () => this.openDay(more, dayAt(column), column, segments))
    })
    this.acceptDrops(week, cells, dayAt)
  }

  private renderDay(
    week: HTMLElement,
    day: Temporal.PlainDate,
    column: number,
    segments: CalendarSegment[],
    left: number,
    outside: boolean
  ): HTMLElement {
    const iso = day.toString()
    const cell = week.createDiv({ cls: 'pm-calendar-day', attr: { 'data-date': iso } })
    cell.style.gridColumn = String(column + 1)
    const work = workCalendar(this.plugin.settings).day(day)
    cell.toggleClass('pm-calendar-day--off', work.off)
    // Beside its own month another one may show the day again, and only one of them is today.
    const twice = outside && this.plugin.settings.calendarScale === 'months'
    cell.toggleClass('pm-calendar-day--today', day.equals(today()) && !twice)
    cell.toggleClass('pm-calendar-day--outside', outside)
    const head = cell.createDiv('pm-calendar-day-head')
    head.createSpan({
      cls: 'pm-calendar-day-number',
      text: String(day.day),
      attr: { 'aria-label': formatDateLong(iso) }
    })
    const { slim } = this.rows
    if (slim && left) head.createSpan({ cls: 'pm-calendar-day-left', text: `+${left}` })
    const mark = workDayText(work)
    if (mark) {
      const tag = head.createSpan({
        cls: 'pm-calendar-day-mark',
        text: t(work.off ? 'workdays.offMark' : 'workdays.workedMark')
      })
      tag.toggleClass('pm-calendar-day-mark--worked', !work.off)
      setTooltip(tag, mark)
    }
    this.renderDividers(cell, head, this.dividers.get(iso) ?? [])
    const add = (): void => this.onAdd({ start: iso, due: iso })
    const has = segments.some((segment) => column >= segment.column && column < segment.column + segment.days)
    if (slim) {
      // Bars are too thin to tell apart, so a day that has any lists them.
      cell.addEventListener('click', () => (has ? this.openDay(cell, day, column, segments, add) : add()))
      return cell
    }
    new IconButton(head)
      .setIcon('plus')
      .setTooltip(t('calendar.addOn', { date: formatDateLong(iso) }))
      .setRevealOnHover(true)
      .onClick((e) => {
        e.stopPropagation()
        add()
      })
    cell.addEventListener('click', add)
    return cell
  }

  /** A line at the end of the day for each project that has a milestone on it, and their name beside the day's number. */
  private renderDividers(cell: HTMLElement, head: HTMLElement, tasks: Task[]): void {
    if (!tasks.length) return
    const ofParent = (task: Task): boolean => this.scope.isParents(task.id)
    const kinds = [...new Set(tasks.map(ofParent))]
    kinds.forEach((parents, at) => {
      const line = cell.createDiv('pm-calendar-divider')
      line.toggleClass(PARENT_MILESTONE, parents)
      line.style.setProperty('--pm-divider-at', String(at))
    })
    const [first] = tasks
    const name = head.createEl('button', { cls: 'pm-calendar-divider-name' })
    renderMilestoneMark(name, first)
    name.createSpan({ cls: 'pm-calendar-divider-title', text: first.title })
    if (tasks.length > 1) name.createSpan({ text: `+${tasks.length - 1}` })
    name.toggleClass(PARENT_MILESTONE, ofParent(first))
    setTooltip(name, tasks.map((task) => describeMilestone(task, this.scope)).join('\n'))
    name.addEventListener('click', (e) => {
      e.stopPropagation()
      if (tasks.length === 1) this.openTask(first)
      else this.openDividers(name, tasks)
    })
  }

  private openDividers(anchor: HTMLElement, tasks: Task[]): void {
    const pop = new Popover({ anchor, width: 280 })
    this.dayList = pop
    pop.contentEl.addClass('pm-calendar-pop')
    pop.contentEl.createDiv({ cls: 'pm-calendar-tray-title', text: formatDateLong(tasks[0].due) })
    const list = pop.contentEl.createDiv('pm-calendar-tray-list')
    for (const task of tasks) this.renderTask(list, task).addEventListener('click', () => pop.close())
    pop.open()
  }

  private renderTask(parent: HTMLElement, task: Task): HTMLElement {
    const owner = this.scope.projectOf(task.id)
    const { statuses, priorities } = this.scope.configOf(task.id)
    const chip = parent.createDiv({ cls: 'pm-calendar-task', attr: { role: 'button', tabindex: '0' } })
    chip.dataset.taskId = task.id
    chip.style.setProperty('--pm-calendar-color', this.colorOf(task))
    if (task.type === 'milestone') {
      renderMilestoneMark(chip, task)
      if (this.scope.isParents(task.id)) markParents(chip, this.scope)
    } else if (this.shown.includes('status')) renderStatusDot(chip, task.status, statuses, 'pm-calendar-task-dot')
    const text = chip.createDiv('pm-calendar-task-text')
    text.createSpan({ cls: 'pm-calendar-task-title', text: task.title })
    if (owner && this.shown.includes('project')) text.createSpan({ cls: 'pm-calendar-task-project', text: owner.title })
    const aside = barAsideText(
      task,
      this.shown.filter((id) => !['title', 'status', 'project'].includes(id)),
      {
        statuses,
        priorities,
        customFields: this.scope.fieldCatalog().customFields,
        progressOf: () => this.scope.progressOf(task.id)
      }
    )
    if (aside) text.createSpan({ cls: 'pm-calendar-task-aside', text: aside })
    chip.toggleClass('pm-calendar-task--closed', this.isClosed(task))
    chip.toggleClass('pm-calendar-task--late', dueUrgency(task, statuses) === 'overdue')
    const dates = [task.type === 'milestone' ? '' : task.start, task.due]
      .filter((date) => parsePlainDate(date))
      .map(formatDateLong)
    const status = getStatusConfig(statuses, task.status)?.label ?? task.status
    setTooltip(
      chip,
      [task.title, owner?.title, status, [...new Set(dates)].join(' – '), aside].filter(Boolean).join(' · ')
    )
    const open = (): void => this.openTask(task)
    chip.addEventListener('click', (e) => {
      e.stopPropagation()
      open()
    })
    chip.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      open()
    })
    chip.addEventListener('contextmenu', (e) => {
      if (!owner) return
      e.preventDefault()
      const menu = new PluginMenu()
      buildTaskContextMenu(menu, this.scope.whole(task), {
        plugin: this.plugin,
        project: owner,
        onRefresh: this.onRefresh
      })
      menu.showAtMouseEvent(e)
    })
    return chip
  }

  private openTask(task: Task): void {
    const owner = this.scope.projectOf(task.id)
    if (owner) openTaskModal(this.plugin, owner, { task: this.scope.whole(task), onSave: () => this.onRefresh() })
  }

  private renderUndated(main: HTMLElement, tasks: Task[]): void {
    const tray = main.createDiv('pm-calendar-tray')
    tray.createDiv({ cls: 'pm-calendar-tray-title', text: t('calendar.undated') })
    tray.createDiv({ cls: 'pm-calendar-tray-hint', text: t('calendar.dragHint') })
    const list = tray.createDiv('pm-calendar-tray-list')
    for (const task of tasks) this.makeDraggable(this.renderTask(list, task), task, () => null)
  }

  /** Everything on a day that has more than its cell can hold. */
  private openDay(
    anchor: HTMLElement,
    day: Temporal.PlainDate,
    column: number,
    segments: CalendarSegment[],
    onAdd?: () => void
  ): void {
    const pop = new Popover({ anchor, width: 280 })
    this.dayList = pop
    pop.contentEl.addClass('pm-calendar-pop')
    pop.contentEl.createDiv({ cls: 'pm-calendar-tray-title', text: formatDateLong(day.toString()) })
    const list = pop.contentEl.createDiv('pm-calendar-tray-list')
    for (const { task, column: from, days } of segments) {
      if (column < from || column >= from + days) continue
      this.renderTask(list, task).addEventListener('click', () => pop.close())
    }
    if (onAdd) {
      new ChipButton(pop.contentEl)
        .setVariant('flat')
        .setIcon('plus')
        .setLabel(t('projectView.addTask'))
        .onClick(() => {
          pop.close()
          onAdd()
        })
    }
    pop.open()
  }

  private columnAt(week: HTMLElement, e: MouseEvent, columns: number): number {
    const { left, width } = week.getBoundingClientRect()
    return Math.min(Math.max(Math.floor(((e.clientX - left) / width) * columns), 0), columns - 1)
  }

  private makeDraggable(chip: HTMLElement, task: Task, grabbed: (e: DragEvent) => Temporal.PlainDate | null): void {
    chip.draggable = true
    chip.addEventListener('dragstart', (e) => {
      this.drag = { task, grabbed: grabbed(e) }
      e.dataTransfer?.setData('text/plain', task.id)
      chip.addClass('pm-dragging')
      // Only once the drag has its picture: the tasks step aside, so that every day takes the drop.
      window.setTimeout(() => this.weeksEl?.addClass('pm-calendar-weeks--dragging'), 0)
    })
    chip.addEventListener('dragend', () => {
      this.drag = null
      chip.removeClass('pm-dragging')
      this.weeksEl?.removeClass('pm-calendar-weeks--dragging')
    })
  }

  private acceptDrops(
    week: HTMLElement,
    cells: (HTMLElement | null)[],
    dayAt: (column: number) => Temporal.PlainDate
  ): void {
    const mark = (at: number | null): void =>
      cells.forEach((cell, column) => cell?.toggleClass('pm-calendar-day--target', column === at))
    week.addEventListener('dragover', (e) => {
      if (!this.drag) return
      const column = this.columnAt(week, e, cells.length)
      mark(column)
      if (cells[column]) e.preventDefault()
    })
    week.addEventListener('dragleave', (e) => {
      if (!week.contains(e.relatedTarget as Node | null)) mark(null)
    })
    week.addEventListener(
      'drop',
      safeAsync(async (e: DragEvent) => {
        mark(null)
        const { drag } = this
        this.drag = null
        const column = this.columnAt(week, e, cells.length)
        if (!drag || !cells[column]) return
        e.preventDefault()
        await this.moveTo(drag, dayAt(column))
      })
    )
  }

  private async moveTo({ task, grabbed }: Drag, day: Temporal.PlainDate): Promise<void> {
    const owner = this.scope.projectOf(task.id)
    if (!owner) return
    const patch =
      this.plugin.settings.calendarSpans && grabbed ? shifted(task, grabbed, day) : duePatch(task, day.toString())
    if ((patch.due ?? task.due) === task.due && (patch.start ?? task.start) === task.start) return
    await editTask(this.plugin, owner, task, patch, this.onRefresh)
  }
}

/** The weeks of a month or a page before and after some days were left out. */
interface Page {
  all: Temporal.PlainDate[]
  frame: CalendarFrame
}

/** Pushes what the calendar showed out of view while the next page follows it in. */
function slide(from: HTMLElement, to: HTMLElement, { by, across }: Turn, scrollTop: number): void {
  const stage = to.parentElement
  const view = to.ownerDocument.defaultView
  if (!stage || !view || !to.animate || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const first = to.firstElementChild as HTMLElement | null
  const months = to.hasClass('pm-calendar-months') ? to.findAll('.pm-calendar-month') : []
  const below = months.find((month) => month.offsetTop > months[0].offsetTop)
  const gap = months.length ? parseFloat(view.getComputedStyle(to).columnGap) || 0 : 0
  if (!first) return
  // Up and down, several months move on by a row, so that the rest stay in sight.
  const far = across
    ? stage.clientWidth + gap
    : below
      ? below.offsetTop - months[0].offsetTop
      : stage.clientHeight + gap
  const at = (px: number): Keyframe => ({ transform: across ? `translateX(${px}px)` : `translateY(${px}px)` })
  from.addClass('pm-calendar-leaving')
  from.setAttribute('inert', '')
  stage.prepend(from)
  from.scrollTop = scrollTop
  const timing = { duration: TURN_MS, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' }
  from.animate([at(0), at(-by * far)], { ...timing, fill: 'forwards' }).onfinish = () => from.remove()
  to.animate([at(by * far), at(0)], timing)
}

const gridName = (grid: CalendarGrid): string => grid.replace('x', '×')

/** "3×2 · 6 months": columns by rows, and what that makes. */
export const gridLabel = (grid: CalendarGrid): string =>
  `${gridName(grid)} · ${t('calendar.months', { count: gridSize(grid).months })}`

export const scaleLabel = (scale: CalendarScale): string =>
  t(scale === 'week' ? 'calendar.week' : scale === 'month' ? 'calendar.month' : 'calendar.severalMonths')

export const colorLabel = (color: CalendarColor): string => t(`calendar.color.${color}`)

/** Both dates moved as far as the pointer went. */
function shifted(task: Task, from: Temporal.PlainDate, to: Temporal.PlainDate): Partial<Pick<Task, 'start' | 'due'>> {
  const days = from.until(to, { largestUnit: 'day' }).days
  const move = (date: string): string => parsePlainDate(date)?.add({ days }).toString() ?? date
  return { ...(task.type !== 'milestone' && task.start && { start: move(task.start) }), due: move(task.due) }
}
