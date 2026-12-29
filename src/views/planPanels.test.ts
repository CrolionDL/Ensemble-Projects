// @vitest-environment happy-dom
import type { App, Plugin } from 'obsidian'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { type ProjectRef, ProjectStore, VaultIndex, setBaseline } from '#store'
import { type FakeAppLike, makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type Project,
  type StateThresholds,
  type Task,
  deviationText,
  makeTask,
  percentText,
  readProjectFields,
  setLocale
} from '@dotpm/core'
import { openBaseline } from '#modals/BaselineModal'
import { parseLimit, renderThresholdFields } from '#ui/ThresholdFields'
import { weeksThatFit } from './heatmap'
import { nextMilestone, renderAttention, renderMilestones } from './panels'
import { baselineSignature, planSignature, projectsIn, renderBaselineCard, renderPlanStrip } from './planPanels'
import { flatRows, renderProjectTable } from './projectTable'

vi.mock('#ui/ModalFactory', () => ({ openTaskByPath: vi.fn<() => Promise<void>>() }))
vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  Modal: class {
    modalEl = activeDocument.body.createDiv('modal')
    contentEl = this.modalEl.createDiv()
    scope = { register: () => undefined }
    onOpen(): void {}
    onClose(): void {}
    setTitle(): void {}
    open(): void {
      this.onOpen()
    }
    close(): void {
      this.onClose()
      this.modalEl.remove()
    }
  },
  ExtraButtonComponent: class {
    setIcon = () => this
    setTooltip = () => this
    setDisabled = () => this
    onClick = () => this
  },
  ButtonComponent: class {
    buttonEl: HTMLButtonElement
    constructor(parent: HTMLElement) {
      this.buttonEl = parent.createEl('button')
    }
    setButtonText(text: string): this {
      this.buttonEl.textContent = text
      return this
    }
    setCta(): this {
      return this
    }
    setDisabled(disabled: boolean): this {
      this.buttonEl.disabled = disabled
      return this
    }
    onClick(run: () => void): this {
      this.buttonEl.addEventListener('click', run)
      return this
    }
  }
}))

const DAY = (day: number): string => `2026-01-${String(day).padStart(2, '0')}`

const found = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('not found')
  return value
}

describe('plan panels', () => {
  let app: FakeAppLike
  let settings: PMSettings
  let index: VaultIndex
  let store: ProjectStore
  let plugin: PMPlugin
  let host: HTMLElement

  const task = (id: string, over: Partial<Task> = {}): Task =>
    makeTask({ id, title: id, status: 'in-progress', start: DAY(1), due: DAY(20), ...over })
  const project = async (title: string, tasks: Task[], parent?: Project): Promise<Project> => {
    const created = await store.createProject(title, 'Projects', { parentPath: parent?.filePath })
    for (const entry of tasks) await store.insertTask(created, entry)
    return created
  }
  const ref = (of: Project): ProjectRef => found(index.projectRef(of.filePath))
  const baseline = (of: Project, reason?: string) =>
    setBaseline({ app: app as unknown as App, index, store }, of.filePath, { reason, date: DAY(1) })
  const button = (text: string, from: ParentNode = activeDocument): HTMLButtonElement =>
    found([...from.querySelectorAll('button')].find((el) => el.textContent === text))
  const texts = (selector: string): string[] => [...host.querySelectorAll(selector)].map((el) => el.textContent)

  const rows = (refs: ProjectRef[], opened: string[] = [], over: Partial<ReturnType<typeof flatRows>[number]> = {}) => {
    host.empty()
    const onOpen = vi.fn<(path: string, open: boolean) => void>()
    const onFoldAll = vi.fn<(fold: boolean) => void>()
    const openProject = vi.fn<(path: string) => Promise<void>>(() => Promise.resolve())
    renderProjectTable(host, {
      plugin,
      title: 'Rows',
      fields: readProjectFields(undefined),
      groups: [{ rows: flatRows(refs).map((row) => ({ ...row, ...over })) }],
      opened: new Set(opened),
      onOpen,
      onFoldAll,
      openProject,
      redraw: () => {}
    })
    return { onOpen, onFoldAll, openProject }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 10, 12) })
    setLocale('zh')
    app = makeFakeApp({ liveMetadataCache: true }).app
    settings = { ...DEFAULT_SETTINGS }
    index = new VaultIndex(app as unknown as App, () => settings)
    index.register({ registerEvent: () => undefined } as unknown as Plugin)
    store = new ProjectStore(app as unknown as App, () => settings, index)
    plugin = {
      app,
      settings,
      index,
      store,
      openAsMarkdown: vi.fn<(path: string) => Promise<void>>(() => Promise.resolve())
    } as unknown as PMPlugin
    host = activeDocument.body.createDiv()
  })
  afterEach(() => {
    activeDocument.body.empty()
    setLocale('en')
    vi.useRealTimers()
  })

  it('shows four sub-projects as worked out by hand, and as planOf has them', async () => {
    const root = await project('总项目', [])
    // Ten of twenty days are gone by the 10th, so each task running 1-20 should be at 50%.
    const parts = [
      await project('用户中心', [task('a', { progress: 60 })], root),
      await project('订单', [task('b', { progress: 45 }), task('b2', { progress: 41 })], root),
      await project('支付', [task('c', { progress: 30 }), task('c2', { progress: 50, start: DAY(10) })], root),
      await project('风控', [task('d', { progress: 45 })], root)
    ]
    await baseline(root)
    rows(parts.map(ref))
    const shown = [...host.querySelectorAll('.pm-project-row')].map((row) =>
      ['actual', 'expected', 'deviation', 'state']
        .map((field) => found(row.querySelector(`.pm-plan-cell--${field}`)))
        .map((el) => el.textContent)
    )
    expect(shown).toEqual([
      ['60%', '50%', '+10%', '正常'],
      ['43%', '50%', '−7%', '关注'],
      // c2 runs 10-20: one of eleven days, so (50 + 9.09) / 2.
      ['40%', '29.5%', '+10.5%', '正常'],
      ['45%', '50%', '−5%', '正常']
    ])
    for (const [i, part] of parts.entries()) {
      const plan = index.planOf(ref(part))
      expect(shown[i][0]).toContain(percentText(found(plan.actual)))
      expect(shown[i][1]).toContain(percentText(found(plan.expected)))
      expect(shown[i][2]).toBe(deviationText(found(plan.deviation), index.thresholdsOf(ref(part))))
    }

    host.empty()
    renderPlanStrip(host, plugin, ref(root))
    expect(texts('.pm-metric-value')).toEqual(['47%', '44.9%', '+2.1%', '正常'])
  })

  it('says why, naming the lag and the late key milestone', async () => {
    const review = task('评审', { type: 'milestone', start: '', status: 'todo', keyMilestone: true })
    const p = await project('P', [task('a', { progress: 41 }), review])
    await baseline(p)
    await store.updateTask(p, '评审', { due: DAY(23) })
    renderPlanStrip(host, plugin, ref(p))
    expect(texts('.pm-plan-state')).toEqual(['关注'])
    expect(texts('.pm-metric-sub').at(-1)).toBe('偏差 −9% · 关键里程碑“评审”晚 3 天')

    host.empty()
    renderMilestones(host, plugin, [ref(p)])
    expect(texts('.pm-timeline-key')).toEqual(['关键'])
    expect(texts('.pm-timeline-late')).toEqual(['晚 3 天'])
  })

  it('takes the next milestone from today on, and counts no cancelled one as delivered', async () => {
    const stone = (id: string, day: number, status = 'todo'): Task =>
      task(id, { type: 'milestone', start: '', due: DAY(day), status })
    const p = await project('P', [
      stone('昨天', 9),
      stone('明天', 11),
      stone('今天', 10),
      stone('交付', 5, 'done'),
      stone('取消', 6, 'cancelled')
    ])
    const { next, late } = nextMilestone(plugin, [ref(p)])
    expect([next?.title, late]).toEqual(['今天', 1])
    renderMilestones(host, plugin, [ref(p)])
    expect(host.textContent).toContain('已完成 1/4 · 1 个已取消')
    expect(texts('.pm-timeline-item--next .pm-timeline-name')).toEqual(['今天'])
    expect(texts('.pm-timeline-over')).toEqual(['逾期 1 天'])
    expect(texts('.pm-timeline-name')).not.toContain('取消')
  })

  it('says beside the state how many sub-projects are off plan, each count showing which', async () => {
    const root = await project('总项目', [])
    const slow = await project('慢', [task('a', { progress: 10 })], root)
    await project('稍慢', [task('b', { progress: 43 })], root)
    await project('准时', [task('c', { progress: 60 })], root)
    await baseline(root)
    const onState = vi.fn<(state: string) => void>()
    renderPlanStrip(host, plugin, ref(root), [], undefined, onState)
    expect(texts('.pm-off-plan')).toEqual(['1 个延期', '1 个关注'])
    button('1 个延期', host).click()
    expect(onState).toHaveBeenCalledWith('delayed')
    expect(projectsIn(plugin, index.childRefs(root.filePath), 'delayed').map(({ path }) => path)).toEqual([
      slow.filePath
    ])
    host.empty()
    renderPlanStrip(host, plugin, ref(slow), [], undefined, onState)
    expect(texts('.pm-off-plan')).toEqual([])
  })

  it('opens the rest of what needs attention in place', async () => {
    const p = await project(
      'P',
      Array.from({ length: 15 }, (_, i) => task(`t${i}`, { due: DAY(9) }))
    )
    renderAttention(host, plugin, [ref(p)])
    expect(texts('.pm-attention-title')).toHaveLength(12)
    button('查看全部 15 项', host).click()
    expect(texts('.pm-attention-title')).toHaveLength(15)
    button('收起', host).click()
    expect(host.querySelectorAll('.pm-hidden .pm-attention-title')).toHaveLength(3)
  })

  it('counts as overdue the very tasks its list opens', async () => {
    const root = await project('总项目', [task('a', { due: DAY(3) })])
    const child = await project('子项目', [task('b', { due: DAY(9) }), task('c', { due: DAY(10) })], root)
    const due = index.openTasksDue([ref(root), ref(child)], 7).filter((entry) => entry.task.due < DAY(10))
    expect(due.map((entry) => entry.task.title)).toEqual(['a', 'b'])
    expect(due).toHaveLength(index.rollupSummary(ref(root)).overdue)
  })

  it('fits whole weeks beside the names', () => {
    expect(weeksThatFit(0)).toBe(12)
    expect(weeksThatFit(832)).toBe(10)
    expect(weeksThatFit(2000)).toBe(12)
    expect(weeksThatFit(300)).toBe(3)
    // Larger text takes wider columns, down to a single week, and never none.
    expect(weeksThatFit(300, 85)).toBe(2)
    expect(weeksThatFit(210, 85)).toBe(1)
    expect(weeksThatFit(100, 85)).toBe(1)
  })

  it('says how far a milestone’s predecessors are, and leaves whether it is done to its status', async () => {
    const other = await project('Q', [task('q', { status: 'done' })])
    const review = task('评审', { type: 'milestone', start: '', due: DAY(5), status: 'todo', dependencies: ['a', 'q'] })
    const p = await project('P', [task('a', { progress: 50 }), review])
    renderMilestones(host, plugin, [ref(p)])
    expect(texts('.pm-timeline-before')).toEqual(['前置 1/2 · 75%'])

    // All of them done and its day gone by: still open until someone says otherwise.
    await store.updateTask(p, 'a', { status: 'done' })
    host.empty()
    renderMilestones(host, plugin, [ref(p)])
    expect(texts('.pm-timeline-before')).toEqual(['前置 2/2 · 100%'])
    expect(texts('.pm-timeline-item--done')).toEqual([])
    expect(host.textContent).toContain('已完成 0/1')

    await store.updateTask(p, '评审', { status: 'done' })
    host.empty()
    renderMilestones(host, plugin, [ref(p)])
    expect(texts('.pm-timeline-before')).toEqual([])
    expect(host.querySelectorAll('.pm-timeline-item--done')).toHaveLength(1)
    expect(other.tasks).toHaveLength(1)
  })

  it('shows no deviation without a baseline, and offers to set one', async () => {
    const review = task('评审', { type: 'milestone', due: DAY(5), status: 'todo', keyMilestone: true })
    const p = await project('P', [task('a', { progress: 10 }), review])
    renderPlanStrip(host, plugin, ref(p))
    expect(texts('.pm-metric-label')).toEqual(['实际', '状态'])
    expect(host.textContent).toContain('未定基线')
    expect(host.textContent).not.toMatch(/落后|领先|持平/)
    rows([ref(p)], [p.filePath])
    expect(texts('.pm-project-row, .pm-plan-row:not(.pm-plan-row--axis), .pm-plan-facts').join(' ')).not.toMatch(
      /落后|领先|持平|应完成/
    )
    expect(texts('.pm-plan-row--axis .pm-plan-figure')).toEqual(['实际', '应完成', '偏差', '状态'])
    renderMilestones(host, plugin, [ref(p)])
    expect(texts('.pm-timeline-late')).toEqual([])

    button('定基线', host).click()
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal tbody')).not.toBeNull())
    button('定基线', found(activeDocument.querySelector('.modal'))).click()
    await vi.waitFor(() => expect(index.baselinesOf(ref(p))).toHaveLength(1))
  })

  it('opens the details of the picked project, and the project itself from its name', async () => {
    const p = await project('P', [task('a', { progress: 30, assignees: ['Ann'] }), task('late', { due: DAY(15) })])
    await baseline(p)
    await store.updateTask(p, 'late', { due: DAY(18) })
    let calls = rows([ref(p)])
    expect(host.querySelector('.pm-plan-detail')).toBeNull()
    found(host.querySelector<HTMLElement>('.pm-project-row')).click()
    expect(calls.onOpen).toHaveBeenCalledExactlyOnceWith(p.filePath, true)

    calls = rows([ref(p)], [p.filePath])
    const detail = found(host.querySelector('.pm-plan-detail'))
    expect(detail.textContent).toContain('Ann')
    expect(detail.querySelectorAll('.pm-plan-list .pm-plan-row:not(.pm-plan-row--axis)')).toHaveLength(2)
    expect(texts('.pm-plan-list .pm-plan-late').sort()).toEqual(['', '晚 3 天'])
    const columns = [
      ...detail.querySelectorAll('.pm-plan-list .pm-plan-row:not(.pm-plan-row--axis) .pm-plan-track')
    ].map((track) => [...track.children].map((el) => el.className))
    expect(columns).toEqual(Array(2).fill(['pm-plan-bar', 'pm-plan-due', 'pm-plan-late']))
    button('P', host).click()
    expect(calls.openProject).toHaveBeenCalledOnce()
    expect(calls.onOpen).not.toHaveBeenCalled()
  })

  it('counts the tasks of a project and those past due, and marks what is archived', async () => {
    const top = await project('P', [task('a', { status: 'done' }), task('b', { due: DAY(5) })])
    const child = await project('C', [task('c', { due: DAY(6) })], top)
    const old = await project('Old', [task('d')], top)
    await store.updateProject(old, { archived: true })
    rows([ref(top)], [top.filePath])
    const counts = (): string[] => texts('.pm-project-row td:nth-child(2), .pm-plan-list .pm-plan-tasks')
    expect(counts()).toEqual(['1/3逾期 2', '任务0/1'])
    expect(button(child.title, host)).toBeDefined()
    expect(host.textContent).not.toContain('Old')

    settings.showArchivedProjects = true
    rows([ref(top)], [top.filePath])
    expect(counts()).toHaveLength(3)
    const names = texts('.pm-plan-list .pm-plan-name')
    expect(names).toContain('Old已归档')
    expect(names).toContain('C')
  })

  it('shows on the tasks of a project which ones its late count is about', async () => {
    const p = await project('P', [
      task('self', { due: DAY(5) }),
      task('fine', {
        due: DAY(28),
        subtasks: [task('below', { due: DAY(5) }), task('done', { due: DAY(5), status: 'done' })]
      })
    ])
    rows([ref(p)], [p.filePath])
    expect(texts('.pm-project-row td:nth-child(2)')[0]).toContain('逾期 2')
    const labels = [...host.querySelectorAll('.pm-plan-list .pm-plan-tasks, .pm-plan-list .pm-plan-row')]
      .map((el) => el.textContent ?? '')
      .join(' ')
    expect(host.querySelectorAll('.pm-plan-list .pm-plan-row:not(.pm-plan-row--axis)')).toHaveLength(2)
    expect(labels).toMatch(/逾期 \d+ 天/)
    expect(labels).toContain('逾期 1')
  })

  it('lists sub-projects in the details only where they have no rows of their own', async () => {
    const top = await project('P', [task('a')])
    await project('C', [task('c')], top)
    const [row] = flatRows([ref(top)])
    const names = (over: Partial<typeof row>): string[] => {
      host.empty()
      renderProjectTable(host, {
        plugin,
        title: 'Rows',
        fields: ['due'],
        groups: [{ rows: [{ ...row, ...over }] }],
        opened: new Set([top.filePath]),
        onOpen: () => {},
        openProject: () => Promise.resolve(),
        redraw: () => {}
      })
      return texts('.pm-plan-list .pm-plan-title')
    }
    expect(names({ childCount: 1 })).toEqual(['a'])
    expect(names({ childCount: 1, collapsed: true })).toEqual(['C', 'a'])
    expect(texts('thead th')).toEqual(['项目', '截止'])
  })

  it('folds and unfolds every row from beside the title', async () => {
    const { onFoldAll } = rows([ref(await project('P', [task('a')]))])
    const buttons = host.querySelectorAll<HTMLElement>('.pm-card-folds button, .pm-card-folds .pm-icon-btn')
    expect(buttons).toHaveLength(1)
    buttons[0].click()
    expect(onFoldAll).toHaveBeenLastCalledWith(false)
    host.empty()
    const open = rows([ref(await project('Q', [task('b')]))], [], { childCount: 1, collapsible: true })
    host.querySelector<HTMLElement>('.pm-card-folds > *')?.click()
    expect(open.onFoldAll).toHaveBeenLastCalledWith(true)
  })

  it('keeps a dragged width, and goes back to fitting on a double click', async () => {
    const p = await project('P', [task('a')])
    plugin.saveSettings = vi.fn<() => Promise<void>>(() => Promise.resolve())
    settings.projectColumnWidths = { actual: 90 }
    rows([ref(p)])
    const actual = found(host.querySelector<HTMLElement>('.pm-project-th--actual'))
    expect(actual.style.width).toBe('90px')
    const grip = found(actual.querySelector<HTMLElement>('.pm-table-resize'))
    grip.setPointerCapture = () => {}
    const at = (type: string, clientX: number): boolean => grip.dispatchEvent(new PointerEvent(type, { clientX }))
    at('pointerdown', 0)
    at('pointermove', 120)
    at('pointerup', 120)
    expect(settings.projectColumnWidths).toEqual({ actual: 120 })
    grip.dispatchEvent(new MouseEvent('dblclick'))
    expect(settings.projectColumnWidths).toEqual({})
  })

  it('asks for a reason to set a baseline anew, and writes nothing when cancelled', async () => {
    const root = await project('Root', [task('a')])
    const child = await project('Child', [task('b')], root)
    openBaseline(plugin, root.filePath)
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal tbody')).not.toBeNull())
    const covered = [...activeDocument.querySelectorAll('.pm-baseline-name')].map((el) => el.textContent)
    expect(covered).toEqual(['Root', 'Child'])
    expect(button('定基线').disabled).toBe(false)
    button('取消').click()
    expect(activeDocument.querySelector('.modal')).toBeNull()
    expect(index.baselinesOf(ref(root))).toHaveLength(0)

    await baseline(child)
    openBaseline(plugin, root.filePath)
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal tbody')).not.toBeNull())
    const confirm = button('重定基线')
    const reason = found(activeDocument.querySelector('textarea'))
    const type = (text: string): void => {
      reason.value = text
      reason.dispatchEvent(new Event('input'))
    }
    expect(confirm.disabled).toBe(true)
    type('   ')
    expect(confirm.disabled).toBe(true)
    type('范围扩大')
    confirm.click()
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal')).toBeNull())
    expect(index.currentBaseline(ref(child))).toMatchObject({ version: 2, reason: '范围扩大' })
    expect(index.currentBaseline(ref(root))).toMatchObject({ version: 1 })
  })

  it('lists every baseline and opens it as it was agreed', async () => {
    const p = await project('P', [task('a'), task('b')])
    await baseline(p)
    const before = baselineSignature(plugin, ref(p))
    await store.updateTask(p, 'a', { due: DAY(23) })
    await store.deleteTask(p, 'b')
    await store.insertTask(p, task('c'))
    await baseline(p, '客户变更')
    expect(baselineSignature(plugin, ref(p))).not.toBe(before)
    renderBaselineCard(host, plugin, ref(p))
    expect(texts('tbody tr').map((text) => text.slice(0, 2))).toEqual(['v2', 'v1'])
    expect(texts('tbody td:last-child')).toEqual(['客户变更', '首次定基线'])
    button('v2', host).click()
    const view = found(activeDocument.querySelector<HTMLElement>('.modal'))
    expect(view.textContent).toContain('原因: 客户变更')
    expect(view.textContent).toContain('1 个任务的完成日期有变，新增 1 个，移除 1 个')
    expect(view.textContent).toContain('这一版移除了：b')
    expect(plugin.openAsMarkdown).not.toHaveBeenCalled()
  })

  it('shows what a baseline would record, and how that differs from the one in force', async () => {
    const p = await project('P', [task('a'), task('b')])
    openBaseline(plugin, p.filePath)
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal tbody')).not.toBeNull())
    const modal = (): HTMLElement => found(activeDocument.querySelector<HTMLElement>('.modal'))
    expect(modal().textContent).toContain('还没有基线，这是第一版')
    expect(modal().querySelectorAll('tbody tr')).toHaveLength(2)
    expect(modal().querySelectorAll('thead th')).toHaveLength(3)
    button('取消').click()

    await baseline(p)
    await store.updateTask(p, 'a', { due: DAY(23) })
    await store.deleteTask(p, 'b')
    await store.insertTask(p, task('c'))
    openBaseline(plugin, p.filePath)
    await vi.waitFor(() => expect(activeDocument.querySelector('.modal tbody')).not.toBeNull())
    expect(modal().textContent).toContain('现有基线：v1')
    expect(modal().textContent).toContain('完成日期晚 3 天')
    expect(modal().textContent).toContain('改期 1 · 新增 1 · 移除 1')
    const last = [...modal().querySelectorAll('tbody tr')].map((row) => row.lastElementChild?.textContent)
    expect(last).toEqual(['晚 3 天', '新增', '已移除'])
    button('取消').click()
  })

  it('names the tasks the baseline lacks', async () => {
    const p = await project('P', [task('a')])
    await baseline(p)
    const before = planSignature(plugin, ref(p))
    await store.insertTask(p, task('新增'))
    await store.insertTask(p, task('没日期', { start: '', due: '' }))
    expect(planSignature(plugin, ref(p))).not.toBe(before)
    renderBaselineCard(host, plugin, ref(p))
    expect(host.textContent).toContain('2 个任务未纳入基线')
    expect(host.textContent).toContain('1 个任务没有截止日期')
    host.empty()
    renderPlanStrip(host, plugin, ref(p))
    expect(texts('.pm-plan-gaps span')).toEqual(['2 个任务未纳入基线 · 1 个任务没有截止日期'])
  })

  describe('state limits', () => {
    const fields = (own: Partial<StateThresholds>, above: ProjectRef[]) => {
      host.empty()
      const onChange = vi.fn<(key: keyof StateThresholds, value: number | false | undefined) => void>()
      renderThresholdFields(host, { plugin, own, above, onChange })
      return onChange
    }
    const placeholders = (): string[] => [...host.querySelectorAll('input')].map((el) => el.placeholder)

    it('names the level each limit comes from', async () => {
      const root = await project('Root', [])
      const child = await project('Child', [], root)
      await store.updateProject(root, { config: { attentionLag: 3, delayedDays: 7 } })
      fields({}, [ref(root), ref(child)])
      expect(placeholders()).toEqual([
        '3（继承自Root）',
        '10（继承自仓库设置）',
        '关闭（继承自仓库设置）',
        '7（继承自Root）'
      ])
      await store.updateProject(child, { config: { attentionLag: 4 } })
      fields({}, [ref(root), ref(child)])
      expect(placeholders()[0]).toBe('4（继承自Child）')
    })

    it('sets a limit, turns days off, and goes back to inheriting in one click', async () => {
      const p = await project('P', [])
      const onChange = fields({ attentionLag: 4, attentionDays: 2 }, [ref(p)])
      const [lag] = host.querySelectorAll('input')
      expect(lag.value).toBe('4')
      lag.value = '6.5'
      lag.dispatchEvent(new Event('change'))
      expect(onChange).toHaveBeenLastCalledWith('attentionLag', 6.5)
      lag.value = '120'
      lag.dispatchEvent(new Event('change'))
      expect(onChange).toHaveBeenCalledOnce()

      const icons = (row: number): NodeListOf<HTMLElement> =>
        host.querySelectorAll('.pm-prop-row--limit')[row].querySelectorAll('.pm-icon-btn')
      icons(0)[0].click()
      expect(onChange).toHaveBeenLastCalledWith('attentionLag', undefined)
      icons(2)[1].click()
      expect(onChange).toHaveBeenLastCalledWith('attentionDays', false)
      expect(icons(1)).toHaveLength(0)
    })

    it('reads whole days or off, and points with decimals', () => {
      expect(['3', '0', '关闭', 'OFF', '1.5', '-1'].map((text) => parseLimit('delayedDays', text))).toEqual([
        3,
        0,
        false,
        false,
        undefined,
        undefined
      ])
      expect(['5.5', '0', '101', 'x', ''].map((text) => parseLimit('attentionLag', text))).toEqual([
        5.5,
        0,
        undefined,
        undefined,
        undefined
      ])
    })

    it('warns when the limits it inherits and its own are the wrong way round', () => {
      fields({ attentionLag: 12 }, [])
      expect(texts('.pm-plan-warning')).toHaveLength(1)
      fields({ attentionLag: 10 }, [])
      expect(texts('.pm-plan-warning')).toHaveLength(0)
    })
  })
})
