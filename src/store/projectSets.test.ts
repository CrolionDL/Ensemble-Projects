import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type PMSettings } from '@dotpm/core'
import type { VaultIndex } from './VaultIndex'
import { ALL_PROJECTS, addedPaths, rememberProjectSet, shownPaths } from './projectSets'

const all = ['A.md', 'A1.md', 'B.md', 'Old.md']
const index = {
  projectRef: (path: string) => (all.includes(path) ? { path } : undefined),
  isArchived: (path: string) => path === 'Old.md',
  descendantRefs: (path: string) => (path === 'A.md' ? [{ path: 'A1.md' }] : []),
  projectPaths: () => ['A.md', 'A1.md', 'B.md']
} as unknown as VaultIndex
const settings = (projectSets: PMSettings['projectSets']): PMSettings => ({ ...DEFAULT_SETTINGS, projectSets })

describe('project sets', () => {
  it('shows the added projects after the own ones, leaving out archived, missing and repeated ones', () => {
    const chosen = settings({ 'A.md': { added: ['B.md', 'A1.md', 'Old.md', 'Gone.md'] } })
    expect(shownPaths({ kind: 'subtree', path: 'A.md' }, chosen, index)).toEqual(['A.md', 'A1.md', 'B.md'])
    expect(addedPaths({ kind: 'subtree', path: 'A.md' }, chosen, index)).toEqual(['B.md'])
    expect(addedPaths({ kind: 'project', path: 'A.md' }, chosen, index)).toEqual(['B.md', 'A1.md'])
    expect(shownPaths({ kind: 'project', path: 'B.md' }, chosen, index)).toEqual(['B.md'])
  })

  it('takes the choice on the page of all projects as a pick, and none as all', () => {
    expect(shownPaths({ kind: 'vault' }, settings({}), index)).toEqual(['A.md', 'A1.md', 'B.md'])
    const picked = settings({ [ALL_PROJECTS]: { added: ['B.md'] } })
    expect(shownPaths({ kind: 'vault' }, picked, index)).toEqual(['B.md'])
    const gone = settings({ [ALL_PROJECTS]: { added: ['Gone.md'] } })
    expect(shownPaths({ kind: 'vault' }, gone, index)).toHaveLength(3)
  })

  it('keeps one choice while the other changes, and forgets an entry that says nothing', () => {
    const live = settings({})
    rememberProjectSet(live, 'A.md', { added: ['B.md'] })
    rememberProjectSet(live, 'A.md', { alone: true })
    expect(live.projectSets).toEqual({ 'A.md': { added: ['B.md'], alone: true } })
    rememberProjectSet(live, 'A.md', { added: [] })
    rememberProjectSet(live, 'A.md', { alone: false })
    expect(live.projectSets).toEqual({})
  })
})
