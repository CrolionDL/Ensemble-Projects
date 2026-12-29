// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, makeProject, makeTask, resolveProjectConfig } from '@dotpm/core'
import { renderSubtasksPanel } from './SubtasksPanel'

it('takes a typed subtask on Enter or when the editor saves, but not while an input method is open', () => {
  const task = makeTask({ title: 'Parent' })
  const config = resolveProjectConfig(makeProject('P', 'P.md'), DEFAULT_SETTINGS)
  const addTyped = renderSubtasksPanel(document.body, {
    task,
    config,
    openSubtask: () => {},
    shown: new Set(),
    pending: () => [],
    removeWritten: () => {},
    inheritedDue: 'Jan 5 (inherited)',
    renderPeople: (container, people) => {
      container.createEl('button', { cls: 'test-person' }).addEventListener('click', () => people.add('Ann'))
    }
  })
  const input = document.querySelector<HTMLInputElement>('.pm-subtask-add-input')
  if (!input) throw new Error('no field')
  const enter = (isComposing: boolean): boolean =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing }))
  const titles = (): string[] => task.subtasks.map((sub) => sub.title)

  input.value = 'xu qiu'
  enter(true)
  expect(titles()).toEqual([])
  input.value = '需求'
  enter(false)
  input.value = '评审'
  document.querySelector<HTMLElement>('.pm-subtask-add-row .test-person')?.click()
  addTyped()
  addTyped()
  expect(titles()).toEqual(['需求', '评审'])
  expect(input.value).toBe('')
  expect(task.subtasks.map((sub) => sub.assignees)).toEqual([[], ['Ann']])
  expect(document.querySelector('.pm-subtask-add-row .pm-subtask-due')?.textContent).toContain('inherited')

  input.value = '上线'
  input.dispatchEvent(new Event('input'))
  document.querySelector<HTMLButtonElement>('.pm-subtask-add .pm-prop-add')?.click()
  expect(titles()).toEqual(['需求', '评审', '上线'])
})

it('switches how a subtask keeps its progress, taking over the number the dates had reached', () => {
  document.body.empty()
  const sub = makeTask({ title: 'Sub', start: '2020-01-01', due: '2020-02-01' })
  const task = makeTask({ title: 'Parent', subtasks: [sub] })
  renderSubtasksPanel(document.body, {
    task,
    config: resolveProjectConfig(makeProject('P', 'P.md'), DEFAULT_SETTINGS),
    openSubtask: () => {},
    shown: new Set(),
    pending: () => [],
    removeWritten: () => {},
    renderPeople: () => {}
  })
  const press = (): void => document.querySelector<HTMLElement>('.pm-subtask-mode .pm-icon-btn')?.click()
  press()
  expect(sub).toMatchObject({ progressMode: 'by-date', progress: 0 })
  press()
  expect(sub).toMatchObject({ progressMode: 'manual', progress: DEFAULT_SETTINGS.progressCeiling })
})
