import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from 'obsidian'
import type PMPlugin from '#main'
import { type PMSettings, DEFAULT_SETTINGS, findTaskById, makeTask, today } from '@dotpm/core'
import { ProjectStore, VaultIndex, takeSnapshot } from '#store'
import { makeFakeApp } from '#test/fakeVault'
import { confirmProgress } from './checks'

const NOW = today().toString()
const ago = (days: number): string => today().subtract({ days }).toString()
const ahead = (days: number): string => today().add({ days }).toString()

describe('checks and progress by date, through the notes', () => {
  let settings: PMSettings
  let store: ProjectStore
  let index: VaultIndex
  let plugin: PMPlugin

  beforeEach(() => {
    settings = structuredClone(DEFAULT_SETTINGS)
    const app = makeFakeApp({ liveMetadataCache: true }).app as unknown as App
    index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => {} } as never)
    store = new ProjectStore(app, () => settings, index)
    plugin = { app, store, index, settings } as unknown as PMPlugin
  })

  const setUp = async () => {
    const project = await store.createProject('P', 'Projects')
    const add = async (title: string, more: object) => {
      const task = makeTask({ title, status: 'in-progress', progress: 20, start: ago(20), ...more })
      await store.insertTask(project, task, null)
      return task.id
    }
    return { project, add, ref: () => index.projectRefs().find((ref) => ref.path === project.filePath)! }
  }

  it('asks again only once the days have passed since the answer', async () => {
    const { project, add, ref } = await setUp()
    const id = await add('asked', { checkEvery: 7 })
    await add('silent', {})
    expect(index.checksDue([ref()]).map(({ task, days, progress }) => [task.title, days, progress])).toEqual([
      ['asked', 20, 20]
    ])
    expect(await confirmProgress(plugin, project.filePath, id)).toBe(true)
    expect(index.checksDue([ref()])).toEqual([])
    const saved = (await store.loadProjectByPath(project.filePath))!
    expect(findTaskById(saved, id)).toMatchObject({ checkedOn: NOW, progress: 20, checkEvery: 7 })
  })

  it('takes a new number as an answer, and writes no day where nobody asks', async () => {
    const { project, add, ref } = await setUp()
    const asked = await add('asked', { checkEvery: 7 })
    const silent = await add('silent', {})
    await store.updateTasks(project, [asked, silent], { progress: 40 })
    expect(index.checksDue([ref()])).toEqual([])
    expect(findTaskById(project, asked)?.checkedOn).toBe(NOW)
    expect(findTaskById(project, silent)?.checkedOn).toBeUndefined()
  })

  it('counts work reckoned from its dates in the total and says so', async () => {
    const { add, ref } = await setUp()
    await add('hand', { progress: 0 })
    await add('dates', { start: ago(4), due: ahead(5), progressMode: 'by-date' })
    expect(index.progressOf(ref())).toBe(25)
    expect(index.byDateCount(ref())).toBe(1)
    expect(takeSnapshot(index, ref()).projects[0].byDate).toBe(1)
  })
})
