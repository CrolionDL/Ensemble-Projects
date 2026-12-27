import { expect, it } from 'vitest'
import { makeProject, DEFAULT_SETTINGS } from '../types'
import { resolveProjectConfig } from './ProjectConfig'
import { arrangeFields, DEFAULT_TASK_LAYOUT, readTaskLayout } from './TaskLayout'

it('reads a template back without what it does not know', () => {
  expect(readTaskLayout({ fields: ['due', 'gone', 'due', 'status'], modules: ['time'] })).toEqual({
    fields: ['due', 'status'],
    modules: ['time']
  })
  expect(readTaskLayout({ fields: ['due', 'repeat'], modules: ['description', 'time'] })).toEqual({
    fields: ['due'],
    modules: ['description', 'repeat', 'time']
  })
  expect(readTaskLayout({ fields: ['due'] })).toBeUndefined()
  expect(readTaskLayout(null)).toBeUndefined()
})

it('puts what a task asks for after the template, but before custom fields that close it', () => {
  const layout = { ...DEFAULT_TASK_LAYOUT, fields: ['due' as const, 'customFields' as const] }
  expect(arrangeFields(layout, (field) => field === 'tags' || field === 'due')).toEqual(['due', 'tags', 'customFields'])
  expect(arrangeFields({ ...layout, fields: ['customFields', 'due'] }, (field) => field === 'tags')).toEqual([
    'customFields',
    'due',
    'tags'
  ])
})

it('takes the template of the nearest project that has one', () => {
  const own = { fields: ['due' as const], modules: [] }
  const project = makeProject('P', 'P.md')
  const resolve = (...above: Parameters<typeof resolveProjectConfig>[3] & object) =>
    resolveProjectConfig(project, DEFAULT_SETTINGS, [], above).taskLayout
  expect(resolve()).toEqual(DEFAULT_TASK_LAYOUT)
  expect(resolve({ taskLayout: own }, {})).toEqual(own)
})
