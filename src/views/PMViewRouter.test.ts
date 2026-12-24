import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { clickTarget, PMViewRouter } from './PMViewRouter'

vi.mock('./DashboardView', () => ({ PM_DASHBOARD_VIEW_TYPE: 'dashboard' }))
vi.mock('./ProjectOverviewView', () => ({ PM_PROJECT_OVERVIEW_VIEW_TYPE: 'overview' }))
vi.mock('./ProjectView', () => ({ PM_PROJECT_VIEW_TYPE: 'project' }))
vi.mock('./ProjectEditView', () => ({ PM_PROJECT_EDIT_VIEW_TYPE: 'edit' }))
vi.mock('./WeeklyUpdateView', () => ({ PM_UPDATE_VIEW_TYPE: 'update' }))
vi.mock('./TaskView', () => ({ PM_TASK_VIEW_TYPE: 'task' }))
vi.mock('./ReleaseNotesView', () => ({ PM_RELEASE_NOTES_VIEW_TYPE: 'notes' }))

interface FakeLeaf {
  type: string
  pinned: boolean
  getViewState(): { type: string; pinned: boolean }
  setViewState(state: { type: string }): Promise<void>
}

describe('PMViewRouter', () => {
  let leaves: FakeLeaf[]
  let recent: FakeLeaf | null
  let router: PMViewRouter

  const addLeaf = (type: string, pinned = false): FakeLeaf => {
    const leaf: FakeLeaf = {
      type,
      pinned,
      getViewState: () => ({ type: leaf.type, pinned: leaf.pinned }),
      setViewState: (state) => {
        leaf.type = state.type
        return Promise.resolve()
      }
    }
    leaves.push(leaf)
    return leaf
  }

  beforeEach(() => {
    leaves = []
    recent = null
    const workspace = {
      getLeavesOfType: (type: string) => leaves.filter((leaf) => leaf.type === type),
      getMostRecentLeaf: () => recent,
      getLeaf: () => addLeaf('empty'),
      revealLeaf: () => Promise.resolve()
    }
    router = new PMViewRouter({ app: { workspace } } as unknown as PMPlugin)
  })

  it('moves between pages in one tab and leaves an open note alone', async () => {
    recent = addLeaf('markdown')
    await router.openDashboard()
    await router.openProjectOverview('a.md')
    await router.openScope({ kind: 'project', path: 'a.md' })
    await router.openProjectEdit('a.md')
    expect(leaves.map((leaf) => leaf.type)).toEqual(['markdown', 'edit'])
    await router.openWeeklyUpdate()
    expect(leaves.map((leaf) => leaf.type)).toEqual(['markdown', 'update'])
    await router.openDashboard()
    expect(leaves.map((leaf) => leaf.type)).toEqual(['markdown', 'dashboard'])
  })

  it('uses the tab in front when several hold a page', async () => {
    addLeaf('dashboard')
    recent = addLeaf('project')
    await router.openProjectOverview('a.md')
    expect(leaves.map((leaf) => leaf.type)).toEqual(['dashboard', 'overview'])
  })

  it('keeps a pinned tab, and opens a new one when asked', async () => {
    recent = addLeaf('dashboard', true)
    await router.openProjectOverview('a.md')
    await router.openProjectOverview('b.md', 'tab')
    expect(leaves.map((leaf) => leaf.type)).toEqual(['dashboard', 'overview', 'overview'])
  })

  it('opens a new tab only for a click with the modifier held', () => {
    const leaf = {} as WorkspaceLeaf
    expect(clickTarget({ button: 0 } as MouseEvent, leaf)).toBe(leaf)
    expect(clickTarget({ button: 0, metaKey: true } as MouseEvent, leaf)).toBe('tab')
  })
})
