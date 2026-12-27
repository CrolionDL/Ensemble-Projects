import { afterEach, describe, expect, it, vi } from 'vitest'
import type PMPlugin from '#main'
import type { ProjectScope } from '#store'
import { type Project, makeProject } from '@dotpm/core'
import { openAddTask } from './addTask'

const opened = vi.hoisted(() => vi.fn<(plugin: object, project: Project, opts: object) => void>())
vi.mock('#ui/ModalFactory', () => ({ openTaskModal: opened }))

describe('openAddTask', () => {
  afterEach(() => opened.mockClear())

  const projects = [makeProject('Parent', 'Parent.md'), makeProject('Child', 'Child.md')]
  const open = (lastTaskProject: string | null, kind = 'vault'): string | undefined => {
    const scope = { spec: { kind }, projects, primary: projects[0], isMulti: true } as unknown as ProjectScope
    openAddTask({ lastTaskProject } as unknown as PMPlugin, scope, { onSave: () => {} })
    return opened.mock.calls[0]?.[1].title
  }

  it('opens the editor at once with several projects in view', () => {
    expect(open(null)).toBe('Parent')
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('starts on the project the last task went to', () => {
    expect(open('Child.md')).toBe('Child')
  })

  it('starts on the project the page is about, whatever is shown beside it', () => {
    expect(open('Child.md', 'project')).toBe('Parent')
  })

  it('leaves out a last project that is not in view', () => {
    expect(open('Elsewhere.md')).toBe('Parent')
  })
})
