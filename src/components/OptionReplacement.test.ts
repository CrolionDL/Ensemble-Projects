import type { App } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import { ProjectStore, VaultIndex } from '#store'
import { type FakeVault, makeFakeApp } from '#test/fakeVault'
import {
  DEFAULT_SETTINGS,
  type PMSettings,
  type ProjectConfig,
  type StatusConfig,
  defaultPriorities,
  defaultStatuses,
  hydrateTaskFromFile,
  parseFrontmatter
} from '@dotpm/core'
import {
  type PaletteEdit,
  type PaletteOption,
  type ReplacementGroup,
  planReplacements,
  replaceBeforeRemoving
} from './OptionReplacement'

const LIST = [
  { id: 'todo', label: 'To do', color: '#111111', icon: '', complete: false },
  { id: 'blocked', label: 'Blocked', color: '#222222', icon: '', complete: false },
  { id: 'shipped', label: 'Shipped', color: '#333333', icon: '', complete: true }
] satisfies StatusConfig[]

const listYaml = (options: StatusConfig[]): string =>
  `config:\n  statuses:\n${options
    .map(
      (o) => `    - id: ${o.id}\n      label: ${o.label}\n      color: "${o.color}"\n      complete: ${o.complete}\n`
    )
    .join('')}`

describe('replacing options before they go', () => {
  let vault: FakeVault
  let settings: PMSettings
  let host: Pick<PMPlugin, 'index' | 'store' | 'settings'>

  const project = (name: string, extra = '') =>
    vault.create(`${name}/${name}.md`, `---\npm-project: true\nid: ${name}\ntitle: ${name}\ntaskIds: []\n${extra}---\n`)
  const task = (owner: string, id: string, status: string, extra = '', folder = '_tasks') =>
    vault.create(
      `${owner}/${folder}/${id}.md`,
      `---\npm-task: true\nid: ${id}\nprojectId: ${owner}\ntitle: ${id}\nstatus: ${status}\n${extra}---\n`
    )
  const note = (path: string) => {
    const parsed = parseFrontmatter(vault.contentAt(path) ?? '')
    if (parsed.kind !== 'frontmatter') throw new Error(`cannot read ${path}`)
    return hydrateTaskFromFile(parsed.frontmatter, '', path).task
  }
  const everything = (): string =>
    vault
      .getMarkdownFiles()
      .map((file) => `${file.path}\n${vault.contentAt(file.path)}`)
      .join('\n')
  const without = <T extends PaletteOption>(options: T[], id: string): T[] => options.filter((o) => o.id !== id)
  const vaultEdit = (id: string): PaletteEdit => ({
    key: 'statuses',
    path: null,
    before: [...settings.statuses],
    after: without(settings.statuses, id)
  })
  const uses = (groups: ReplacementGroup[]) =>
    groups.map((g) => [g.from.id, g.uses.map((u) => [u.project.title, u.count, u.archived])])

  beforeEach(() => {
    const fake = makeFakeApp({ liveMetadataCache: true })
    vault = fake.vault
    settings = { ...structuredClone(DEFAULT_SETTINGS), statuses: defaultStatuses(), priorities: defaultPriorities() }
    const app = fake.app as unknown as App
    const index = new VaultIndex(app, () => settings)
    index.register({ registerEvent: () => {}, register: () => {} } as never)
    host = { index, settings, store: new ProjectStore(app, () => settings, index) }
  })

  it('counts the tasks a vault option is on, archived ones included, and moves them all', async () => {
    await project('A')
    await task('A', 'a1', 'blocked')
    await task('A', 'a2', 'blocked', '', '_tasks/Archive')
    await task('A', 'a3', 'todo')
    await project('Old', 'archived: true\n')
    await task('Old', 'o1', 'blocked')
    host.index.build()

    const ask = vi.fn<(groups: ReplacementGroup[]) => Promise<string[]>>(async () => ['review'])
    expect(await replaceBeforeRemoving(host, [vaultEdit('blocked')], { ask })).toBe(true)
    expect(ask).toHaveBeenCalledOnce()
    expect(uses(ask.mock.calls[0][0])).toEqual([
      [
        'blocked',
        [
          ['A', 2, false],
          ['Old', 1, true]
        ]
      ]
    ])
    expect(ask.mock.calls[0][0][0].options.some((option) => option.id === 'blocked')).toBe(false)
    expect(note('A/_tasks/a1.md').status).toBe('review')
    expect(note('A/_tasks/Archive/a2.md').status).toBe('review')
    expect(note('A/_tasks/a3.md').status).toBe('todo')
    expect(note('Old/_tasks/o1.md').status).toBe('review')
  })

  it('writes nothing when the reader backs out, and asks nothing for an unused option', async () => {
    await project('A')
    await task('A', 'a1', 'blocked')
    host.index.build()
    const before = everything()
    expect(await replaceBeforeRemoving(host, [vaultEdit('blocked')], { ask: async () => null })).toBe(false)
    expect(everything()).toBe(before)

    const ask = vi.fn<() => Promise<null>>()
    expect(await replaceBeforeRemoving(host, [vaultEdit('review')], { ask })).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    expect(everything()).toBe(before)
  })

  it('follows a project list to the sub-projects using it, not to those with their own', async () => {
    await project('Root', listYaml(LIST))
    await task('Root', 'r1', 'blocked')
    await project('Child', 'parent: "[[Root/Root]]"\n')
    await task('Child', 'c1', 'blocked')
    await project('Shelved', 'parent: "[[Child/Child]]"\narchived: true\n')
    await task('Shelved', 's1', 'blocked')
    await project('Own', `parent: "[[Root/Root]]"\n${listYaml(LIST)}`)
    await task('Own', 'w1', 'blocked')
    await project('Other')
    await task('Other', 'x1', 'blocked')
    host.index.build()

    const ask = vi.fn<(groups: ReplacementGroup[]) => Promise<string[]>>(async () => ['todo'])
    const edit: PaletteEdit = { key: 'statuses', path: 'Root/Root.md', before: LIST, after: without(LIST, 'blocked') }
    expect(await replaceBeforeRemoving(host, [edit], { ask })).toBe(true)
    expect(ask.mock.calls[0][0][0].options.map((option) => option.id)).toEqual(['todo', 'shipped'])
    expect(['Root/_tasks/r1', 'Child/_tasks/c1', 'Shelved/_tasks/s1'].map((p) => note(`${p}.md`).status)).toEqual([
      'todo',
      'todo',
      'todo'
    ])
    expect(note('Own/_tasks/w1.md').status).toBe('blocked')
    expect(note('Other/_tasks/x1.md').status).toBe('blocked')
  })

  it('leaves a project with its own list alone when the vault drops an option that list keeps', async () => {
    await project('Own', listYaml(LIST))
    await task('Own', 'w1', 'blocked')
    host.index.build()
    expect(await planReplacements(host, [vaultEdit('blocked')])).toEqual([])
  })

  it('offers the project list for a task still on a vault option that list leaves out', async () => {
    await project('Own', listYaml(LIST))
    await task('Own', 'w1', 'review')
    host.index.build()
    const [group] = await planReplacements(host, [vaultEdit('review')])
    expect(group.options.map((option) => option.id)).toEqual(['todo', 'blocked', 'shipped'])
  })

  it('keeps completion dates when a project goes back to inheriting', async () => {
    await project('Root', listYaml(LIST))
    await task('Root', 'r1', 'shipped', 'completed: "2026-01-05"\n')
    await task('Root', 'r2', 'todo')
    await project('Child', 'parent: "[[Root/Root]]"\n')
    await task('Child', 'c1', 'shipped', 'completed: "2026-01-06"\n')
    host.index.build()

    const root = await host.store.loadProjectByPath('Root/Root.md')
    if (!root) throw new Error('no project')
    const edit: PaletteEdit = { key: 'statuses', path: 'Root/Root.md', before: LIST, after: undefined }
    const cleared = await replaceBeforeRemoving(host, [edit], {
      ask: async (groups) => {
        expect(uses(groups).map(([id]) => id)).toEqual(['shipped'])
        return ['done']
      },
      stage: async (_key, options) => {
        const config: ProjectConfig = { statuses: [...LIST, ...(options as StatusConfig[])] }
        await host.store.updateProject(root, { config })
      }
    })
    expect(cleared).toBe(true)
    expect(note('Root/_tasks/r1.md')).toMatchObject({ status: 'done', completed: '2026-01-05' })
    expect(note('Child/_tasks/c1.md')).toMatchObject({ status: 'done', completed: '2026-01-06' })
  })

  it('handles priorities the same way', async () => {
    await project('A')
    await task('A', 'a1', 'todo', 'priority: high\n')
    host.index.build()
    const { priorities } = settings
    const edit: PaletteEdit = { key: 'priorities', path: null, before: priorities, after: without(priorities, 'high') }
    expect(await replaceBeforeRemoving(host, [edit], { ask: async () => ['low'] })).toBe(true)
    expect(note('A/_tasks/a1.md')).toMatchObject({ priority: 'low', status: 'todo' })
  })

  it('keeps the option when a project could not be written', async () => {
    await project('A')
    await task('A', 'a1', 'blocked')
    host.index.build()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(host.store, 'updateTasks').mockRejectedValue(new Error('disk full'))
    expect(await replaceBeforeRemoving(host, [vaultEdit('blocked')], { ask: async () => ['todo'] })).toBe(false)
    expect(note('A/_tasks/a1.md').status).toBe('blocked')
  })
})
