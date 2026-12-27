import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { App } from 'obsidian'
import { expect, it } from 'vitest'
import { makeFakeApp } from '#test/fakeVault'
import { DEFAULT_SETTINGS, flattenTasks, makeTask, type Project } from '@dotpm/core'
import { ProjectStore } from '../../src/store/ProjectStore'
import { VaultIndex } from '../../src/store/VaultIndex'

const FOLDER = 'Demo projects'
type Row = [title: string, start: string, due: string, progress: number, note?: string]

interface Demo {
  title: string
  owner: string
  color: string
  /** Plain average of the five deliverables, worked out by hand. */
  expected: number
  rows: Row[]
  milestone: [title: string, due: string]
}

// Sixteen weeks from 2026-11-02; the week of 2026-12-21 is the eighth.
const DEMOS: Demo[] = [
  {
    title: 'Accounts',
    owner: 'Alice Zhang',
    color: '#4f8fd9',
    expected: 66,
    rows: [
      ['Accounts requirements', '2026-11-02', '2026-11-15', 100],
      ['Accounts outline design', '2026-11-16', '2026-12-06', 100],
      ['Accounts interface definition', '2026-12-07', '2026-12-20', 100],
      ['Accounts detailed design', '2026-12-21', '2027-01-17', 30],
      ['Accounts integration test', '2027-01-18', '2027-01-29', 0]
    ],
    milestone: ['Accounts design review', '2026-12-04']
  },
  {
    title: 'Orders',
    owner: 'Ben Li',
    color: '#3fa796',
    expected: 52,
    rows: [
      ['Orders requirements', '2026-11-02', '2026-11-22', 100],
      ['Orders outline design', '2026-11-23', '2026-12-13', 100],
      ['Orders interface definition', '2026-12-14', '2026-12-27', 30],
      ['Orders detailed design', '2026-12-14', '2027-01-24', 30],
      ['Orders integration test', '2027-01-25', '2027-02-07', 0]
    ],
    milestone: ['Orders design review', '2026-12-11']
  },
  {
    title: 'Payments',
    owner: 'Clara Wang',
    color: '#d99a3d',
    expected: 44,
    rows: [
      ['Payments requirements', '2026-11-02', '2026-11-22', 100],
      ['Payments outline design', '2026-11-23', '2026-12-20', 30],
      ['Payments interface definition', '2026-12-07', '2027-01-03', 30, 'Waiting for the risk rules to be agreed on.'],
      ['Payments detailed design', '2026-12-14', '2027-01-31', 30],
      ['Payments reconciliation design', '2026-12-14', '2027-02-14', 30]
    ],
    milestone: ['Payments design review', '2027-01-08']
  },
  {
    title: 'Risk control',
    owner: 'David Zhao',
    color: '#cc6666',
    expected: 26,
    rows: [
      ['Risk control requirements', '2026-11-16', '2026-12-06', 100],
      [
        'Risk control rules design',
        '2026-12-07',
        '2026-12-20',
        30,
        'The rules are not settled, so later work cannot start.'
      ],
      ['Risk control interface definition', '2026-12-21', '2027-01-10', 0],
      ['Risk control model design', '2026-12-21', '2027-01-31', 0],
      ['Risk control integration test', '2027-02-01', '2027-02-21', 0]
    ],
    milestone: ['Risk control design review', '2027-01-15']
  }
]

const average = (project: Project): number => {
  const work = project.tasks.filter((task) => task.type === 'task')
  return work.reduce((sum, task) => sum + task.progress, 0) / work.length
}

it('writes the demo projects', async () => {
  const target = process.env.DEMO_VAULT
  if (!target || !existsSync(target)) throw new Error('set DEMO_VAULT to an existing vault')

  const { app, vault } = makeFakeApp({ liveMetadataCache: true })
  const typed = app as unknown as App
  const settings = () => DEFAULT_SETTINGS
  const store = new ProjectStore(typed, settings, new VaultIndex(typed, settings))

  const root = await store.createProject('System design', FOLDER, {
    icon: '🎼',
    color: '#7a6fc2',
    teamMembers: DEMOS.map((demo) => demo.owner),
    description: 'Made-up data, for testing only.'
  })
  const ids = new Map<string, string>()
  const projects: Project[] = []
  for (const demo of DEMOS) {
    const project = await store.createProject(demo.title, FOLDER, {
      color: demo.color,
      icon: '📁',
      parentPath: root.filePath,
      teamMembers: [demo.owner],
      description: 'Made-up data, for testing only.'
    })
    projects.push(project)
    let previous: string | undefined
    for (const [title, start, due, progress, note] of demo.rows) {
      const task = makeTask({
        title,
        start,
        due,
        progress,
        description: note ?? '',
        assignees: [demo.owner],
        status: progress === 100 ? 'done' : progress > 0 ? 'in-progress' : 'todo',
        completed: progress === 100 ? due : ''
      })
      // Parallel deliverables start before the one above them ends, so they carry no link.
      const above = demo.rows.find((row) => ids.get(row[0]) === previous)
      if (previous && above && above[2] < start) task.dependencies = [previous]
      await store.insertTask(project, task)
      ids.set(title, task.id)
      previous = task.id
    }
    const [title, due] = demo.milestone
    const passed = due < '2026-12-24'
    await store.insertTask(
      project,
      makeTask({
        title,
        type: 'milestone',
        start: '',
        due,
        assignees: [demo.owner],
        priority: 'high',
        status: passed ? 'done' : 'todo',
        progress: passed ? 100 : 0,
        completed: passed ? due : ''
      })
    )
  }

  // A second store reads the notes back, so the check covers what is on disk.
  const reader = new ProjectStore(typed, settings, new VaultIndex(typed, settings))
  for (const [i, demo] of DEMOS.entries()) {
    const project = await reader.loadProjectByPath(projects[i].filePath)
    if (!project) throw new Error(`could not read ${demo.title}`)
    expect(project.parentPath).toBe(root.filePath)
    expect(flattenTasks(project.tasks)).toHaveLength(6)
    expect(average(project)).toBe(demo.expected)
  }

  const index = new VaultIndex(typed, settings)
  index.build()
  const progress = (path: string): number => {
    const ref = index.projectRef(path)
    if (!ref) throw new Error(`not indexed: ${path}`)
    return Math.round(index.progressOf(ref) ?? -1)
  }
  expect(projects.map((project) => progress(project.filePath))).toEqual(DEMOS.map((demo) => demo.expected))
  expect(progress(root.filePath)).toBe(47)

  const files = (vault as unknown as { files: Map<string, { content: string }> }).files
  const clash = [...files.keys()].filter((path) => existsSync(join(target, path)))
  if (clash.length) throw new Error(`already there, nothing written: ${clash.join(', ')}`)
  for (const [path, { content }] of files) {
    mkdirSync(dirname(join(target, path)), { recursive: true })
    writeFileSync(join(target, path), content, { flag: 'wx' })
  }
  console.log(`wrote ${files.size} notes`)
})
