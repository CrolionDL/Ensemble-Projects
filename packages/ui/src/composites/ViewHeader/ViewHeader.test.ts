// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PRIORITIES,
  DEFAULT_STATUSES,
  makeDefaultFilter,
  makeTask,
  type CustomFieldDef,
  type GroupState,
  type SortRule,
  type FilterState,
  type NonWorkingDays,
  DEFAULT_PROJECT_LIST_FIELDS,
  type ProjectListField,
  type ProjectListFilter,
  type ViewFields
} from '@dotpm/core'
import { setPlatform } from '#platform'
import { domPlatform } from '../../dom-platform'
import { ChipButton } from '#primitives/ChipButton'
import { SplitButton } from '#primitives/SplitButton'
import { renderBreadcrumb } from './Breadcrumb'
import { openFieldsPopover } from './fieldsPopover'
import { describeCondition, openFilterPopover, renderFilterPanel, type FilterSetup } from './filterPopover'
import { openGroupPopover } from './groupPopover'
import { openNonWorkingDaysPopover } from './nonWorkingDaysPopover'
import { openProjectFieldsPopover } from './projectFieldsPopover'
import { openProjectFilterPopover, renderProjectFilterPanel } from './projectFilterPopover'
import { type AdderProject, openProjectAdder, type ProjectAdderProps } from './projectAdder'
import { renderViewTabs } from './viewTabs'
import { openSavedViewsPopover, type SavedViewsProps } from './savedViewsPopover'
import type { BoardColumn } from '../../views/boardColumns'
import { openSearchPopover, SearchBox } from './SearchBox'
import { openSortPopover, type SortField } from './sortPopover'
import type { TuneItem } from './tunePopover'
import { openTuneSheet, type TuneSheetProps } from './tuneSheet'
import { ViewHeader } from './ViewHeader'

function noop(): void {}

const FIELDS: CustomFieldDef[] = [
  { id: 'estimate', name: 'Estimate', type: 'number' },
  { id: 'secret', name: 'Secret', type: 'text', filterable: false }
]

const TASKS = [
  makeTask({ id: 'a', status: 'todo', assignees: ['Ada'] }),
  makeTask({ id: 'b', status: 'todo' }),
  makeTask({ id: 'c', status: 'done', archived: true })
]

function setupFor(filter: FilterState): FilterSetup {
  return {
    filter,
    tasks: TASKS,
    ctx: { statuses: DEFAULT_STATUSES, customFields: FIELDS },
    priorities: DEFAULT_PRIORITIES,
    priorityIcons: 'chevrons',
    projects: []
  }
}

const openPanel = (filter: FilterState, onChange: () => void = noop): void => {
  openFilterPopover(document.body.createDiv(), setupFor(filter), onChange, 'list')
}

const panelRow = (label: string): HTMLElement | undefined =>
  document.body
    .findAll('.pm-filter-pop .pm-pop-item')
    .find((row) => row.find('.pm-pop-item-label')?.textContent === label)

const menuTitles = (): string[] => document.body.findAll('.menu .menu-item-title').map((item) => item.textContent ?? '')

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  document.body.empty()
})

describe('ChipButton', () => {
  it('keeps icon, label, badge and chevron in that order whatever order they are set in', () => {
    const button = new ChipButton(document.body)
      .setChevron(true)
      .setBadge('2')
      .setLabel('Filter')
      .setIcon('list-filter')
    expect(Array.from(button.el.children).map((child) => child.className)).toEqual([
      'pm-chip-btn-icon',
      'pm-chip-btn-label',
      'pm-chip-btn-badge',
      'pm-chip-btn-chevron'
    ])
    button.setBadge('')
    expect(button.el.find('.pm-chip-btn-badge')).toBeNull()
  })

  it('is square only while its icon is all it shows', () => {
    const button = new ChipButton(document.body).setIcon('sliders-horizontal').setLabel('')
    expect(button.el.hasClass('pm-chip-btn--icon-only')).toBe(true)
    button.setBadge('3')
    expect(button.el.hasClass('pm-chip-btn--icon-only')).toBe(false)
    button.setBadge('')
    expect(button.el.hasClass('pm-chip-btn--icon-only')).toBe(true)
    button.setLabel('Filter')
    expect(button.el.hasClass('pm-chip-btn--icon-only')).toBe(false)
  })
})

describe('SplitButton', () => {
  it('hands the chevron to the menu handler, to open the menu under it', () => {
    const onMenu = vi.fn<(anchor: HTMLElement) => void>()
    const button = new SplitButton(document.body).setLabel('Add task').onMenu('More to add', onMenu)
    const chevron = button.el.find('.pm-split-btn-menu')
    chevron?.click()
    expect(onMenu).toHaveBeenCalledWith(chevron)
  })
})

describe('filter panel', () => {
  it('describes a condition by operator and value', () => {
    const setup = setupFor(makeDefaultFilter())
    const words = (condition: FilterState['conditions'][number]): string[] => {
      const { op, value } = describeCondition(setup, condition)
      return [op, value]
    }
    expect(words({ field: 'status', op: 'any', value: ['todo', 'in-progress'] })).toEqual([
      'is any of',
      `${DEFAULT_STATUSES[0].label}, ${DEFAULT_STATUSES[1].label}`
    ])
    expect(words({ field: 'due', op: 'bucket', value: 'overdue' })).toEqual(['is', 'Overdue'])
    expect(words({ field: 'cf:estimate', op: 'between', value: [2, 8] })).toEqual(['is between', '2 to 8'])
    expect(words({ field: 'tag', op: 'empty' })).toEqual(['is empty', ''])
  })

  it('clears every condition from its foot', () => {
    const filter: FilterState = { showArchived: true, conditions: [{ field: 'status', op: 'any', value: ['todo'] }] }
    openPanel(filter)
    expect(document.body.findAll('.pm-filter-list-row').length).toBe(2)
    document.body.find('.pm-filter-list-foot .pm-pop-item')?.click()
    expect(filter).toEqual({ showArchived: false, conditions: [] })
  })

  it('offers the built-in fields and every custom field not opted out', () => {
    openPanel(makeDefaultFilter())
    const labels = document.body.findAll('.pm-filter-pop .pm-pop-item-label').map((el) => el.textContent)
    expect(labels).toEqual([
      'Status',
      'Priority',
      'Assignee',
      'Tag',
      'Due date',
      'Start date',
      'Type',
      'Title',
      'Estimate',
      'Include archived'
    ])
  })

  it('adds a condition from the value list, counting unarchived tasks, and goes back to what applies', () => {
    const filter = makeDefaultFilter()
    openPanel(filter)
    panelRow('Status')?.click()
    const todo = panelRow(DEFAULT_STATUSES[0].label)
    expect(todo?.find('.pm-pop-item-note')?.textContent).toBe('2')
    expect(panelRow('Done')?.find('.pm-pop-item-note')?.textContent).toBe('0')
    todo?.click()
    expect(filter.conditions).toEqual([{ field: 'status', op: 'any', value: ['todo'] }])
    document.body.find('.pm-pop-head--title .pm-icon-btn')?.click()
    expect(document.body.findAll('.pm-filter-list-row').length).toBe(1)
  })

  it('changes the operator, and drops a condition whose values are cleared', () => {
    const filter: FilterState = { showArchived: false, conditions: [{ field: 'status', op: 'any', value: ['todo'] }] }
    openPanel(filter)
    panelRow('Status')?.click()
    document.body
      .findAll('.pm-filter-pop-op')
      .find((op) => op.textContent === 'is none of')
      ?.click()
    expect(filter.conditions).toEqual([{ field: 'status', op: 'none', value: ['todo'] }])
    panelRow(DEFAULT_STATUSES[0].label)?.click()
    expect(filter.conditions).toEqual([])
  })

  it('filters by text as it is typed', () => {
    const filter = makeDefaultFilter()
    openPanel(filter)
    panelRow('Title')?.click()
    const input = document.body.querySelector<HTMLInputElement>('.pm-filter-pop-value input')
    if (!input) throw new Error('no text field')
    input.value = 'copy'
    input.dispatchEvent(new Event('input'))
    expect(filter.conditions).toEqual([{ field: 'title', op: 'contains', value: 'copy' }])
  })

  it('lists the applied conditions, edits one and goes back to the list', () => {
    const onChange = vi.fn<() => void>()
    const filter: FilterState = {
      showArchived: false,
      conditions: [
        { field: 'status', op: 'any', value: ['todo'] },
        { field: 'due', op: 'bucket', value: 'overdue' }
      ]
    }
    openFilterPopover(document.body.createDiv(), setupFor(filter), onChange, 'list')
    const rows = (): HTMLElement[] => document.body.findAll('.pm-filter-list-row')
    expect(rows().map((row) => row.find('.pm-pop-item-note')?.textContent)).toEqual([
      `is ${DEFAULT_STATUSES[0].label}`,
      'is Overdue'
    ])
    rows()[1].find('.pm-pop-item')?.click()
    expect(document.body.find('.pm-pop-title')?.textContent).toBe('Due date')
    document.body.find('.pm-pop-head--title .pm-icon-btn')?.click()
    expect(rows().length).toBe(2)

    rows()[0].find('.pm-filter-list-remove')?.click()
    expect(filter.conditions.map((c) => c.field)).toEqual(['due'])
    expect(rows().length).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('opens the list on the field picker while nothing applies, with a way back', () => {
    const filter = makeDefaultFilter()
    openFilterPopover(document.body.createDiv(), setupFor(filter), noop, 'list')
    expect(document.body.find('.pm-pop-title')?.textContent).toBe('Add filter')
    document.body.find('.pm-pop-head--title .pm-icon-btn')?.click()
    expect(document.body.find('.pm-pop-item--accent')?.textContent).toContain('Add filter')
    expect(document.body.find('.pm-filter-list-foot')).toBeNull()
  })

  it('leaves Clear all out of the list for a host that has its own', () => {
    const filter: FilterState = { showArchived: false, conditions: [{ field: 'status', op: 'any', value: ['todo'] }] }
    renderFilterPanel(document.body.createDiv(), setupFor(filter), noop, 'list', { showClear: false })
    expect(document.body.findAll('.pm-filter-list-row').length).toBe(1)
    expect(document.body.find('.pm-filter-list-foot')).toBeNull()
  })
})

describe('saved views popover', () => {
  const views = [
    { id: 'v1', name: 'Mine', modeIcon: 'table' },
    { id: 'v2', name: 'Roadmap', isDefault: true }
  ]
  const props = (overrides: Partial<SavedViewsProps> = {}): SavedViewsProps => ({
    views,
    activeId: 'v2',
    changes: [],
    canSave: true,
    storageNote: 'Kept in the note of Alpha.',
    builtInName: 'All projects',
    onSelect: vi.fn<(id: string | null) => void>(),
    onSave: vi.fn<(name: string, isDefault: boolean) => Promise<void>>(async () => {}),
    onUpdate: vi.fn<(id: string) => Promise<void>>(async () => {}),
    onRevert: vi.fn<() => void>(),
    onRename: vi.fn<(id: string, name: string) => Promise<void>>(async () => {}),
    onDelete: vi.fn<(id: string) => Promise<void>>(async () => {}),
    onReorder: vi.fn<(ids: string[]) => Promise<void>>(async () => {}),
    onSetDefault: vi.fn<(id: string | null) => Promise<void>>(async () => {}),
    ...overrides
  })
  const rows = (): HTMLElement[] => document.body.findAll('.pm-saved-view-row')
  const action = (row: HTMLElement, label: string): HTMLButtonElement | null =>
    row.querySelector<HTMLButtonElement>(`.pm-saved-view-action[aria-label="${label}"]`)

  it('lists the built-in view first, marks the active one and stars the default', () => {
    openSavedViewsPopover(document.body.createEl('button'), props())
    const mains = document.body.findAll('.pm-saved-view-main')
    expect(mains.map((row) => row.find('.pm-pop-item-label')?.textContent)).toEqual(['All projects', 'Mine', 'Roadmap'])
    expect(mains.map((row) => !row.find('.pm-pop-check')?.hasClass('pm-pop-check--hidden'))).toEqual([
      false,
      false,
      true
    ])
    expect(action(rows()[2], 'Opens with this view')?.hasClass('is-default')).toBe(true)
    expect(document.body.find('.pm-saved-views-dirty')).toBeNull()
  })

  it('offers update, save as new and revert while the active view has unsaved changes', async () => {
    const p = props({ changes: ['Filter', 'Sort'] })
    openSavedViewsPopover(document.body.createEl('button'), p)
    expect(document.body.find('.pm-saved-views-dirty-note')?.textContent).toBe('Unsaved changes: Filter, Sort')
    document.body.find('.pm-saved-views-dirty-actions .mod-cta')?.click()
    await vi.waitFor(() => expect(p.onUpdate).toHaveBeenCalledWith('v2'))

    openSavedViewsPopover(document.body.createEl('button'), p)
    document.body
      .querySelector<HTMLButtonElement>('.pm-saved-views-dirty-actions [aria-label="Revert changes"]')
      ?.click()
    expect(p.onRevert).toHaveBeenCalled()
  })

  it('selects, stars and deletes through its callbacks', async () => {
    const p = props()
    openSavedViewsPopover(document.body.createEl('button'), p)
    action(rows()[1], 'Delete view')?.click()
    await vi.waitFor(() => expect(p.onDelete).toHaveBeenCalledWith('v1'))

    openSavedViewsPopover(document.body.createEl('button'), p)
    action(rows()[1], 'Open with this view')?.click()
    await vi.waitFor(() => expect(p.onSetDefault).toHaveBeenCalledWith('v1'))

    openSavedViewsPopover(document.body.createEl('button'), p)
    action(rows()[2], 'Opens with this view')?.click()
    await vi.waitFor(() => expect(p.onSetDefault).toHaveBeenCalledWith(null))

    openSavedViewsPopover(document.body.createEl('button'), p)
    document.body.findAll('.pm-saved-view-main')[0].click()
    expect(p.onSelect).toHaveBeenCalledWith(null)
  })

  it('renames a view in place', async () => {
    const p = props()
    openSavedViewsPopover(document.body.createEl('button'), p)
    action(rows()[1], 'Rename view')?.click()
    const input = document.body.querySelector<HTMLInputElement>('.pm-saved-view-rename')
    if (!input) throw new Error('no rename field')
    expect(input.value).toBe('Mine')
    input.value = 'Only mine'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.waitFor(() => expect(p.onRename).toHaveBeenCalledWith('v1', 'Only mine'))
  })

  it('reorders by dragging one view onto another', async () => {
    const p = props()
    openSavedViewsPopover(document.body.createEl('button'), p)
    rows()[2].dispatchEvent(new Event('dragstart'))
    rows()[1].dispatchEvent(new Event('drop'))
    await vi.waitFor(() => expect(p.onReorder).toHaveBeenCalledWith(['v2', 'v1']))
  })

  it('moves a view down onto the one below it', async () => {
    const p = props()
    openSavedViewsPopover(document.body.createEl('button'), p)
    rows()[1].dispatchEvent(new Event('dragstart'))
    rows()[2].dispatchEvent(new Event('drop'))
    await vi.waitFor(() => expect(p.onReorder).toHaveBeenCalledWith(['v2', 'v1']))
  })

  it('saves the current state under the typed name, as the default when asked', async () => {
    const p = props()
    openSavedViewsPopover(document.body.createEl('button'), p)
    document.body.querySelector<HTMLButtonElement>('.pm-saved-views-foot button')?.click()
    expect(document.body.find('.pm-saved-views-storage')?.textContent).toBe('Kept in the note of Alpha.')
    const input = document.body.querySelector<HTMLInputElement>('.pm-saved-views-foot input.pm-pop-field')
    const star = document.body.querySelector<HTMLInputElement>('.pm-saved-views-check input')
    if (!input || !star) throw new Error('no save form')
    input.value = 'Urgent only'
    star.checked = true
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.waitFor(() => expect(p.onSave).toHaveBeenCalledWith('Urgent only', true))
  })

  it('refuses to save while nothing differs from the defaults', () => {
    openSavedViewsPopover(document.body.createEl('button'), props({ canSave: false }))
    expect(document.body.querySelector<HTMLButtonElement>('.pm-saved-views-foot button')?.disabled).toBe(true)
  })
})

describe('sort popover', () => {
  const fields: SortField[] = [
    { id: 'title', label: 'Task' },
    { id: 'status', label: 'Status', ends: ['To Do', 'Cancelled'] },
    { id: 'due', label: 'Due' }
  ]
  const open = (sort: SortRule[], onReset = vi.fn<() => void>()) => {
    const onChange = vi.fn<() => void>()
    openSortPopover(document.body.createEl('button'), { fields, sort, onChange, onReset })
    return onChange
  }
  const selects = (cls: string): HTMLSelectElement[] =>
    Array.from(document.body.querySelectorAll<HTMLSelectElement>(`select.${cls}`))

  it('adds keys up to the limit and names directions by field', () => {
    const sort: SortRule[] = [{ key: 'status', dir: 'asc' }]
    const onChange = open(sort)
    const add = (): void => document.body.querySelector<HTMLButtonElement>('.pm-sort-add')?.click()
    add()
    add()
    expect(sort.map((rule) => rule.key)).toEqual(['status', 'title', 'due'])
    expect(document.body.querySelector<HTMLButtonElement>('.pm-sort-add')?.disabled).toBe(true)
    expect(document.body.find('.pm-sort-pop-count')?.textContent).toBe('3 of 3')
    expect(Array.from(selects('pm-sort-dir')[2].options).map((o) => o.text)).toEqual(['Earliest first', 'Latest first'])
    expect(Array.from(selects('pm-sort-dir')[0].options).map((o) => o.text)).toEqual(['To Do first', 'Cancelled first'])
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('changes the field and the direction of a key, and removes one', () => {
    const sort: SortRule[] = [
      { key: 'status', dir: 'asc' },
      { key: 'title', dir: 'asc' }
    ]
    open(sort)
    const field = selects('pm-sort-field')[1]
    expect(Array.from(field.options).map((o) => o.value)).toEqual(['title', 'due'])
    field.value = 'due'
    field.dispatchEvent(new Event('change'))
    const dir = selects('pm-sort-dir')[0]
    dir.value = 'desc'
    dir.dispatchEvent(new Event('change'))
    expect(sort).toEqual([
      { key: 'status', dir: 'desc' },
      { key: 'due', dir: 'asc' }
    ])
    document.body.querySelector<HTMLButtonElement>('.pm-sort-remove')?.click()
    expect(sort).toEqual([{ key: 'due', dir: 'asc' }])
  })

  it('moves a key to another rank by dragging it', () => {
    const sort: SortRule[] = [
      { key: 'status', dir: 'asc' },
      { key: 'title', dir: 'asc' }
    ]
    open(sort)
    const rows = document.body.findAll('.pm-sort-row')
    rows[1].dispatchEvent(new Event('dragstart'))
    rows[0].dispatchEvent(new Event('drop'))
    expect(sort.map((rule) => rule.key)).toEqual(['title', 'status'])
  })

  it('moves a key down to the last rank', () => {
    const sort: SortRule[] = [
      { key: 'status', dir: 'asc' },
      { key: 'title', dir: 'asc' },
      { key: 'due', dir: 'desc' }
    ]
    open(sort)
    const rows = document.body.findAll('.pm-sort-row')
    rows[0].dispatchEvent(new Event('dragstart'))
    rows[2].dispatchEvent(new Event('drop'))
    expect(sort.map((rule) => rule.key)).toEqual(['title', 'due', 'status'])
  })

  it('resets through the view', () => {
    const onReset = vi.fn<() => void>()
    open([], onReset)
    expect(document.body.find('.pm-sort-pop .pm-pop-empty')).not.toBeNull()
    document.body.querySelector<HTMLButtonElement>('.pm-sort-pop .pm-pop-head-action')?.click()
    expect(onReset).toHaveBeenCalled()
  })
})

describe('group popover', () => {
  const columns = (group: GroupState): BoardColumn[] =>
    ['todo', 'doing', 'done'].map((id, index) => ({
      id,
      label: id,
      tasks: index === 2 ? [] : [makeTask({ id })],
      hidden: group.columns?.[group.field]?.hidden?.includes(id) ?? false
    }))
  const open = (group: GroupState) => {
    const onChange = vi.fn<() => void>()
    openGroupPopover(document.body.createEl('button'), {
      fields: [
        { id: 'status', label: 'Status' },
        { id: 'priority', label: 'Priority' }
      ],
      group,
      field: () => group.field,
      columns: () => columns(group),
      onChange
    })
    return onChange
  }

  it('switches the field, hides empty columns and hides one by its eye', () => {
    const group: GroupState = { field: 'status' }
    const onChange = open(group)
    const row = document.body.findAll('.pm-vis-row')
    expect(row.map((r) => r.find('.pm-vis-detail')?.textContent)).toEqual(['1', '1', 'empty'])
    row[1].querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(group.columns?.status?.hidden).toEqual(['doing'])
    document.body.querySelector<HTMLInputElement>('.pm-group-pop input[type=checkbox]')?.click()
    expect(group.hideEmpty).toBe(true)
    const field = document.body.querySelector<HTMLSelectElement>('select.pm-group-field')
    if (!field) throw new Error('no field picker')
    field.value = 'priority'
    field.dispatchEvent(new Event('change'))
    expect(group.field).toBe('priority')
    expect(group.columns?.status?.hidden).toEqual(['doing'])
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('shows every hidden column again and reorders by dragging', () => {
    const group: GroupState = { field: 'status', columns: { status: { hidden: ['todo'] } } }
    open(group)
    document.body.querySelector<HTMLButtonElement>('.pm-group-pop .pm-pop-head-action')?.click()
    expect(group.columns?.status?.hidden).toBeUndefined()
    const rows = document.body.findAll('.pm-vis-row')
    rows[2].dispatchEvent(new Event('dragstart'))
    rows[0].dispatchEvent(new Event('drop'))
    expect(group.columns?.status?.order).toEqual(['done', 'todo', 'doing'])
  })
})

describe('fields popover', () => {
  const catalog = { customFields: [{ id: 'client', name: 'Client', type: 'text' as const }], multi: false }
  const open = (fields: ViewFields, mode: 'table' | 'kanban' = 'table') => {
    const onChange = vi.fn<() => void>()
    openFieldsPopover(document.body.createEl('button'), { mode, fields, catalog, onChange })
    return onChange
  }
  const labels = (): (string | undefined)[] =>
    document.body.findAll('.pm-fields-body > .pm-vis-list:first-child .pm-vis-label').map((el) => el.textContent ?? '')

  it('lists the table columns with their widths, the title locked', () => {
    open({})
    expect(labels()).toEqual([
      'Task',
      'Status',
      'Priority',
      'Tags',
      'Assignees',
      'Due',
      'Working days left',
      'Progress',
      'Time',
      'Client'
    ])
    const first = document.body.find('.pm-vis-row')
    expect(first?.find('.pm-vis-lock')).not.toBeNull()
    expect(first?.find('.pm-vis-detail')?.textContent).toBe('fill')
    expect(document.body.findAll('.pm-vis-detail')[1].textContent).toBe('130')
  })

  it('hides a field by its eye and shows it again in its place', () => {
    const fields: ViewFields = {}
    const onChange = open(fields)
    document.body.findAll('.pm-vis-row')[1].querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(fields.table?.visible).not.toContain('status')
    expect(document.body.findAll('.pm-vis-row')[1].hasClass('is-hidden')).toBe(true)
    document.body.find('.pm-vis-row.is-hidden')?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(fields.table).toBeUndefined()
    expect(labels()).toEqual([
      'Task',
      'Status',
      'Priority',
      'Tags',
      'Assignees',
      'Due',
      'Working days left',
      'Progress',
      'Time',
      'Client'
    ])
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('forgets a list put back to the defaults', () => {
    const fields: ViewFields = { kanban: { visible: ['priority', 'time', 'tags', 'progress', 'assignees'] } }
    open(fields, 'kanban')
    const due = document.body.findAll('.pm-vis-row.is-hidden').find((row) => row.dataset.id === 'due')
    due?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(fields.kanban).toBeUndefined()
  })

  it('reorders by dragging, hides all and resets widths', () => {
    const fields: ViewFields = { table: { visible: ['title', 'status', 'due'], knowsTags: true, widths: { due: 70 } } }
    open(fields)
    const row = (id: string): HTMLElement | null => document.body.find(`.pm-vis-row[data-id="${id}"]`)
    row('due')?.dispatchEvent(new Event('dragstart'))
    row('status')?.dispatchEvent(new Event('drop'))
    expect(fields.table?.visible).toEqual(['title', 'due', 'status'])
    const [reset, hideAll] = document.body.findAll('.pm-fields-foot button') as HTMLButtonElement[]
    reset.click()
    expect(fields.table?.widths).toBeUndefined()
    hideAll.click()
    expect(fields.table?.visible).toEqual(['title'])
    expect(document.body.findAll('.pm-vis-row:not(.is-hidden)')).toHaveLength(1)
  })

  it('keeps a field where it was dragged while it is hidden', () => {
    const fields: ViewFields = {}
    open(fields)
    const rows = document.body.findAll('.pm-vis-row')
    rows.at(-1)?.dispatchEvent(new Event('dragstart'))
    rows[1].dispatchEvent(new Event('drop'))
    const moved = labels()
    expect(moved.slice(0, 3)).toEqual(['Task', 'Client', 'Status'])
    const eye = (): HTMLButtonElement | null =>
      document.body.findAll('.pm-vis-row')[1].querySelector<HTMLButtonElement>('.pm-vis-eye')
    eye()?.click()
    expect(labels()).toEqual(moved)
    expect(fields.table?.visible).not.toContain('cf:client')
    eye()?.click()
    expect(labels()).toEqual(moved)
    expect(fields.table?.visible[1]).toBe('cf:client')
  })

  it('switches to another presentation by its tab', () => {
    open({})
    document.body.findAll('.pm-fields-tabs button')[1].click()
    expect(document.body.findAll('.pm-vis-row:not(.is-hidden)').map((row) => row.dataset.id)).toEqual(['title'])
    expect(document.body.find('.pm-vis-detail')).toBeNull()
  })
})

describe('non-working days popover', () => {
  it('toggles weekends and holidays and leads to the calendar', () => {
    const days: NonWorkingDays = {}
    const onChange = vi.fn<() => void>()
    const onCalendar = vi.fn<() => void>()
    openNonWorkingDaysPopover(document.body.createEl('button'), { days, onChange, onCalendar })
    const boxes = document.body.findAll('.pm-days-pop input[type=checkbox]') as HTMLInputElement[]
    boxes[0].click()
    expect(days).toEqual({ weekends: true })
    boxes[0].click()
    boxes[1].click()
    expect(days).toEqual({ holidays: true })
    expect(onChange).toHaveBeenCalledTimes(3)
    document.body.find('.pm-days-list .pm-prop-add')?.click()
    expect(onCalendar).toHaveBeenCalledOnce()
  })
})

describe('project filter popover', () => {
  it('checks progress stages and tags, then clears them', () => {
    const filter: ProjectListFilter = {}
    const onChange = vi.fn<() => void>()
    openProjectFilterPopover(document.body.createEl('button'), {
      filter,
      progress: { 'not-started': 2, 'in-progress': 5, complete: 1 },
      tags: [{ tag: 'client', count: 3 }],
      onChange
    })
    const rows = (): HTMLElement[] => document.body.findAll('.pm-project-filter .pm-pop-item')
    expect(rows().map((row) => row.find('.pm-pop-item-note')?.textContent)).toEqual(['2', '5', '1', '3'])
    rows()[2].click()
    rows()[3].click()
    expect(filter).toEqual({ progress: ['complete'], tags: ['client'] })
    rows()[3].click()
    expect(filter).toEqual({ progress: ['complete'] })
    document.body.find('.pm-project-filter .pm-chip-btn')?.click()
    expect(filter).toEqual({})
    expect(onChange).toHaveBeenCalledTimes(4)
  })

  it('leaves Clear all out for a host that has its own', () => {
    renderProjectFilterPanel(document.body.createDiv(), {
      filter: { progress: ['complete'] },
      progress: { 'not-started': 2, 'in-progress': 5, complete: 1 },
      tags: [],
      onChange: noop,
      showClear: false
    })
    expect(document.body.find('.pm-project-filter .pm-pop-head-action')).toBeNull()
  })
})

describe('project fields popover', () => {
  const ids = (selector: string): (string | undefined)[] => document.body.findAll(selector).map((row) => row.dataset.id)

  it('hides, shows and puts back the columns, with the title locked first', () => {
    const onChange = vi.fn<(shown: ProjectListField[]) => void>()
    const all = ids.bind(null, '.pm-vis-row')
    openProjectFieldsPopover(document.body.createEl('button'), {
      shown: ['tasks', 'actual', 'due'],
      onChange: (shown) => onChange(shown)
    })
    expect(ids('.pm-vis-row:not(.is-hidden)')).toEqual(['project', 'tasks', 'actual', 'due'])
    expect(ids('.pm-vis-row.is-hidden')).toEqual(['timeline', 'expected', 'deviation', 'state', 'members'])
    expect(document.body.find('.pm-vis-row')?.find('.pm-vis-eye')).toBeNull()
    const order = all()

    document.body.find('.pm-vis-row[data-id="tasks"]')?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(onChange).toHaveBeenLastCalledWith(['actual', 'due'])
    expect(all()).toEqual(order)
    document.body.find('.pm-vis-row[data-id="members"]')?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(onChange).toHaveBeenLastCalledWith(['actual', 'members', 'due'])
    document.body.find('.pm-vis-row[data-id="tasks"]')?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    expect(onChange).toHaveBeenLastCalledWith(['tasks', 'actual', 'members', 'due'])
    expect(document.body.querySelector<HTMLButtonElement>('.pm-fields-foot .pm-chip-btn')?.disabled).toBe(false)

    document.body.find('.pm-vis-row[data-id="due"]')?.querySelector<HTMLButtonElement>('.pm-vis-eye')?.click()
    document.body.find('.pm-fields-foot .pm-chip-btn')?.click()
    expect(onChange).toHaveBeenLastCalledWith([...DEFAULT_PROJECT_LIST_FIELDS])
  })
})

describe('breadcrumb', () => {
  it('opens an ancestor, the switcher and the mode menu', () => {
    const onOpen = vi.fn<(newTab: boolean) => void>()
    const onCurrent = vi.fn<(newTab: boolean) => void>()
    const onMode = vi.fn<(anchor: HTMLElement) => void>()
    const nav = renderBreadcrumb(document.body, {
      ancestors: [{ title: 'Acme', onOpen }],
      title: 'Website',
      onOpen: onCurrent,
      foldLabel: 'Parent projects',
      mode: { icon: 'table', label: 'Table', tooltip: 'View mode: Table', onOpen: onMode }
    })
    nav
      .querySelector<HTMLButtonElement>('.pm-crumb--ancestor')
      ?.dispatchEvent(new MouseEvent('click', { ctrlKey: true }))
    expect(onOpen).toHaveBeenCalledWith(true)
    nav.querySelector<HTMLButtonElement>('.pm-crumb--current')?.click()
    expect(onCurrent).toHaveBeenCalledWith(false)
    nav.querySelector<HTMLButtonElement>('.pm-crumb--mode')?.click()
    expect(onMode).toHaveBeenCalled()
  })

  it('lists the folded ancestors in a menu', () => {
    const onOpen = vi.fn<(newTab: boolean) => void>()
    const nav = renderBreadcrumb(document.body, {
      ancestors: [
        { title: 'Clients', onOpen: noop },
        { title: 'Acme', onOpen }
      ],
      title: 'Website',
      foldLabel: 'Parent projects'
    })
    nav.querySelector<HTMLButtonElement>('.pm-crumb-fold')?.click()
    expect(menuTitles()).toEqual(['Clients', 'Acme'])
    document.body.findAll('.menu .menu-item')[1].click()
    expect(onOpen).toHaveBeenCalledWith(false)
  })

  it('tints a scoped title and shows its badge', () => {
    const nav = renderBreadcrumb(document.body, {
      ancestors: [],
      title: 'Website, Shop',
      badge: '+1',
      scoped: true,
      foldLabel: ''
    })
    const current = nav.find('.pm-crumb--current')
    expect(current?.hasClass('pm-crumb--scoped')).toBe(true)
    expect(current?.find('.pm-crumb-badge')?.textContent).toBe('+1')
  })

  it('leaves a title that leads nowhere inert', () => {
    const nav = renderBreadcrumb(document.body, { ancestors: [], title: 'All projects', foldLabel: '' })
    expect(nav.querySelector<HTMLButtonElement>('.pm-crumb--current')?.disabled).toBe(true)
    expect(nav.find('.pm-crumb-fold')).toBeNull()
  })
})

describe('SearchBox', () => {
  it('clears on the first Escape and closes on the second', () => {
    const onChange = vi.fn<(value: string) => void>()
    const box = new SearchBox(document.body, {
      value: 'checkout',
      label: 'Search',
      placeholder: 'Search tasks',
      clearLabel: 'Clear',
      onChange
    })
    expect(box.el.hasClass('is-open')).toBe(true)
    const input = box.el.querySelector<HTMLInputElement>('input')
    if (!input) throw new Error('no input')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(onChange).toHaveBeenCalledWith('')
    expect(input.value).toBe('')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(box.el.hasClass('is-open')).toBe(false)
  })

  it('shows a query set elsewhere without reporting it back', () => {
    const onChange = vi.fn<(value: string) => void>()
    const box = new SearchBox(document.body, { value: '', label: 'Search', placeholder: '', clearLabel: '', onChange })
    box.setValue('copy')
    expect(box.el.querySelector<HTMLInputElement>('input')?.value).toBe('copy')
    expect(box.el.hasClass('is-open')).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('opens in a popover with the field focused', () => {
    openSearchPopover(document.body.createDiv(), {
      value: 'copy',
      label: 'Search',
      placeholder: '',
      clearLabel: '',
      onChange: noop
    })
    const input = document.body.querySelector<HTMLInputElement>('.pm-pop .pm-search-box-input')
    expect(input?.value).toBe('copy')
    expect(document.activeElement).toBe(input)
  })
})

describe('ViewHeader', () => {
  const LEVELS = ['pm-vh--icons', 'pm-vh--tuned', 'pm-vh--folded', 'pm-vh--tight', 'pm-vh--terse', 'pm-vh--bare']

  /** A header whose row fits once `fitsAt` is applied. */
  function mountHeader(fitsAt: string): ViewHeader {
    const header = new ViewHeader(document.body)
    const row = header.el.find('.pm-vh-row')
    if (!row) throw new Error('no row')
    Object.defineProperty(row, 'clientWidth', { value: 400 })
    Object.defineProperty(row, 'scrollWidth', { get: () => (header.el.hasClass(fitsAt) ? 380 : 600) })
    return header
  }

  const applied = (header: ViewHeader): string[] => LEVELS.filter((level) => header.el.hasClass(level))

  it('steps through the compact levels until the row fits', () => {
    const header = mountHeader('pm-vh--folded').setTuneItems(() => [])
    header.fit()
    expect(applied(header)).toEqual(['pm-vh--icons', 'pm-vh--tuned', 'pm-vh--folded'])
    expect(header.el.hasClass('pm-vh--measuring')).toBe(false)
    header.destroy()
  })

  it('skips folding into Tune when the view gives it nothing to list', () => {
    const header = mountHeader('pm-vh--folded')
    header.fit()
    expect(applied(header)).toEqual(['pm-vh--icons', 'pm-vh--folded'])
    header.destroy()
  })

  it('stays at full labels when everything fits', () => {
    const header = new ViewHeader(document.body)
    header.fit()
    expect(header.el.hasClass('pm-vh--icons')).toBe(false)
    header.destroy()
  })

  it('lists the controls with their state and opens the one picked from the Tune button', () => {
    const onOpen = vi.fn<(anchor: HTMLElement) => void>()
    const control = vi.fn<(parent: HTMLElement) => void>()
    const items: TuneItem[][] = [
      [
        { icon: 'list-filter', label: 'Filter', state: '5', onOpen },
        { icon: 'arrow-down-up', label: 'Sort', state: 'Priority +1', onOpen: noop }
      ],
      [{ icon: 'zoom-in', label: 'Zoom', control }]
    ]
    const header = new ViewHeader(document.body).setTuneItems(() => items)
    header.tune.el.click()
    const rows = document.body.findAll('.pm-tune-pop .pm-pop-item')
    expect(
      rows.map((row) => [row.find('.pm-pop-item-label')?.textContent, row.find('.pm-pop-item-note')?.textContent])
    ).toEqual([
      ['Filter', '5'],
      ['Sort', 'Priority +1']
    ])
    expect(document.body.findAll('.pm-tune-pop .pm-pop-list').length).toBe(2)
    expect(control).toHaveBeenCalledWith(document.body.find('.pm-tune-row'))
    rows[0].click()
    expect(onOpen).toHaveBeenCalledWith(header.tune.el)
    expect(document.body.find('.pm-tune-pop')).toBeNull()
    header.destroy()
  })
})

describe('tune sheet', () => {
  function sheetProps(state: { filters: number; shown: number }): TuneSheetProps {
    return {
      tabs: [
        {
          id: 'filter',
          label: 'Filter',
          badge: () => (state.filters ? String(state.filters) : ''),
          render: (parent, changed) => {
            const add = parent.createEl('button', { cls: 'add-filter', text: 'Add' })
            add.addEventListener('click', () => {
              state.filters++
              state.shown -= 10
              changed()
            })
          }
        },
        { id: 'sort', label: 'Sort', render: (parent) => parent.createDiv({ cls: 'sort-panel' }) }
      ],
      clear: {
        label: 'Clear all',
        canClear: () => state.filters > 0,
        onClear: () => {
          state.filters = 0
          state.shown = 42
        }
      },
      doneLabel: () => `Show ${state.shown} tasks`
    }
  }

  const done = (): string | null | undefined => document.body.find('.pm-tune-sheet-done')?.textContent
  const clear = (): HTMLElement | null => document.body.find('.pm-tune-sheet-clear')

  it('follows each edit in the tab badge, Clear all and the closing button', () => {
    const state = { filters: 0, shown: 42 }
    openTuneSheet(document.body.createDiv(), sheetProps(state))
    expect(done()).toBe('Show 42 tasks')
    expect(clear()?.hasClass('pm-hidden')).toBe(true)
    document.body.find('.add-filter')?.click()
    expect(done()).toBe('Show 32 tasks')
    expect(document.body.find('.pm-tune-sheet-tab.pm-chip-btn--active .pm-chip-btn-badge')?.textContent).toBe('1')
    expect(clear()?.hasClass('pm-hidden')).toBe(false)
    clear()?.click()
    expect(done()).toBe('Show 42 tasks')
    expect(clear()?.hasClass('pm-hidden')).toBe(true)
  })

  it('switches panels by tab and closes from its button', () => {
    openTuneSheet(document.body.createDiv(), sheetProps({ filters: 0, shown: 42 }))
    document.body.findAll('.pm-tune-sheet-tab')[1].click()
    expect(document.body.find('.sort-panel')).not.toBeNull()
    expect(document.body.find('.add-filter')).toBeNull()
    expect(document.body.find('.pm-tune-sheet-tab.pm-chip-btn--active')?.getAttribute('aria-selected')).toBe('true')
    document.body.find('.pm-tune-sheet-done')?.click()
    expect(document.body.find('.pm-tune-sheet')).toBeNull()
  })
})

describe('ViewHeader on a phone', () => {
  afterEach(() => setPlatform(domPlatform))

  it('lays out as two rows without measuring, and opens the sheet and the More menu', () => {
    setPlatform({ ...domPlatform, isPhone: () => true })
    const sheet = vi.fn<() => TuneSheetProps>(() => ({ tabs: [], doneLabel: () => 'Show 3 tasks' }))
    const build = vi.fn<(menu: unknown, anchor: HTMLElement) => void>()
    const header = new ViewHeader(document.body)
      .setTuneItems(() => [])
      .setTuneSheet(sheet)
      .setMoreMenu(build)
    header.fit()
    expect(header.el.hasClass('pm-vh--phone')).toBe(true)
    expect(header.el.hasClass('pm-vh--icons')).toBe(false)
    header.tune.el.click()
    expect(sheet).toHaveBeenCalled()
    expect(document.body.find('.pm-pop--sheet .pm-tune-sheet')).not.toBeNull()
    header.el.find('.pm-vh-more button')?.click()
    expect(build).toHaveBeenCalledWith(expect.anything(), header.el.find('.pm-vh-more button'))
    header.destroy()
  })

  it('has no More button off a phone', () => {
    const header = new ViewHeader(document.body).setMoreMenu(noop)
    expect(header.el.find('.pm-vh-more')).toBeNull()
    header.destroy()
  })
})

describe('view tabs', () => {
  const draw = (onOpen: (id: string, newTab: boolean) => void): HTMLElement[] =>
    renderViewTabs(document.body, {
      label: 'Views',
      tabs: ['overview', 'table', 'kanban'].map((id) => ({ id, icon: id, label: id })),
      active: 'table',
      onOpen
    }).findAll('button')

  it('marks the page in view and opens another, or the same one in a new tab', () => {
    const onOpen = vi.fn<(id: string, newTab: boolean) => void>()
    const tabs = draw(onOpen)
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    tabs[1].click()
    expect(onOpen).not.toHaveBeenCalled()
    tabs[2].click()
    tabs[1].dispatchEvent(new MouseEvent('click', { metaKey: true }))
    expect(onOpen.mock.calls).toEqual([
      ['kanban', false],
      ['table', true]
    ])
  })

  it('moves the focus with the arrow keys, around the ends', () => {
    const tabs = draw(noop)
    tabs[2].focus()
    tabs[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(document.activeElement).toBe(tabs[0])
  })
})

describe('add projects panel', () => {
  const projects: AdderProject[] = [
    { path: 'acme', title: 'Acme', section: 'Same', taskCount: 4 },
    { path: 'web', title: 'Website', parent: 'acme', section: 'Same', taskCount: 10 },
    { path: 'shop', title: 'Shop', parent: 'acme', section: 'Same', taskCount: 5 },
    { path: 'ops', title: 'Ops', section: 'Other', taskCount: 2 },
    { path: 'net', title: 'Network', parent: 'ops', section: 'Other', taskCount: 1 }
  ]
  const open = (props: Partial<ProjectAdderProps> = {}): void => {
    openProjectAdder(document.body.createEl('button'), {
      projects,
      selected: [],
      onChange: noop,
      ...props
    })
  }
  const line = (path: string): HTMLElement => {
    const el = document.body.find(`.pm-adder-line[data-path="${path}"]`)
    if (!el) throw new Error(`no row for ${path}`)
    return el
  }
  const box = (path: string): HTMLInputElement => line(path).find('input') as HTMLInputElement
  const pick = (path: string): void => line(path).find('.pm-adder-row')?.click()
  const titles = (): string[] =>
    document.body.findAll('.pm-adder-row .pm-pop-item-label').map((el) => el.textContent ?? '')

  it('opens the nearest section out and the rest only as far as what is ticked', () => {
    open()
    expect(titles()).toEqual(['Acme', 'Website', 'Shop', 'Ops'])
    document.body.empty()
    open({ selected: ['net'] })
    expect(titles()).toEqual(['Acme', 'Website', 'Shop', 'Ops', 'Network'])
    expect(box('ops').indeterminate).toBe(true)
  })

  it('reports each tick at once and stays open, a parent standing for its branch', () => {
    const onChange = vi.fn<(paths: string[]) => void>()
    open({ onChange })
    pick('ops')
    pick('acme')
    pick('shop')
    expect(onChange.mock.calls.map(([paths]) => paths)).toEqual([
      ['ops', 'net'],
      ['acme', 'web', 'shop', 'ops', 'net'],
      ['acme', 'web', 'ops', 'net']
    ])
    expect(document.body.find('.pm-adder')).not.toBeNull()
  })

  it('ticks all projects or the other ones from its foot', () => {
    const onChange = vi.fn<(paths: string[]) => void>()
    open({ selected: ['shop'], onChange })
    const [all, invert] = document.body.findAll('.pm-adder-foot button') as HTMLButtonElement[]
    invert.click()
    expect(onChange).toHaveBeenLastCalledWith(['acme', 'web', 'ops', 'net'])
    all.click()
    expect(onChange).toHaveBeenLastCalledWith(['acme', 'web', 'shop', 'ops', 'net'])
    expect(all.disabled).toBe(true)
    invert.click()
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(box('shop').checked).toBe(false)
  })

  it("lists the page's own project as ticked, whatever is picked around it", () => {
    const onChange = vi.fn<(paths: string[]) => void>()
    const own = projects.map((project) => ({ ...project, fixed: project.path === 'web' }))
    open({ projects: own, current: 'web', onChange })
    expect([box('web').checked, box('web').disabled]).toEqual([true, true])
    expect(box('acme').indeterminate).toBe(true)
    pick('web')
    expect(onChange).not.toHaveBeenCalled()
    pick('acme')
    expect(onChange).toHaveBeenLastCalledWith(['acme', 'shop'])
    expect(box('acme').checked).toBe(true)
    document.body.findAll('.pm-adder-foot button')[1]?.click()
    expect(onChange).toHaveBeenLastCalledWith(['ops', 'net'])
    expect(box('web').checked).toBe(true)
  })

  it('closes for the sub-projects switch', () => {
    const onChange = vi.fn<(on: boolean) => void>()
    open({ subProjects: { on: true, onChange } })
    const sub = document.body.find('.pm-adder-sub input') as HTMLInputElement
    sub.checked = false
    sub.dispatchEvent(new Event('change'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(document.body.find('.pm-adder')).toBeNull()
  })

  it('searches titles as a flat list', () => {
    open()
    const search = document.body.find('input.pm-pop-field') as HTMLInputElement
    search.value = 'net'
    search.dispatchEvent(new Event('input'))
    expect(titles()).toEqual(['Network'])
  })
})
