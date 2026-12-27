// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import type { ProjectRef, SnapshotRef } from '#store'
import { type SnapshotProject, setLocale } from '@dotpm/core'

const shown = vi.hoisted(() => ({ el: null as unknown as HTMLElement, keys: new Map<string, () => void>() }))
vi.mock('obsidian', async (original) => {
  class Button {
    buttonEl: HTMLButtonElement
    constructor(parent: HTMLElement) {
      this.buttonEl = parent.createEl('button')
    }
    private then(run: () => void): this {
      run()
      return this
    }
    setIcon = () => this
    setTooltip = (text: string) => this.then(() => this.buttonEl.setAttribute('aria-label', text))
    setButtonText = (text: string) => this.then(() => this.buttonEl.setText(text))
    setDisabled = (off: boolean) => this.then(() => this.buttonEl.toggleAttribute('disabled', off))
    onClick = (run: () => void) => this.then(() => this.buttonEl.addEventListener('click', run))
  }
  return {
    ...(await original<object>()),
    ButtonComponent: Button,
    ExtraButtonComponent: Button,
    Modal: class {
      modalEl = document.body.createDiv()
      contentEl = this.modalEl.createDiv()
      scope = { register: (_: string[], key: string, run: () => void) => shown.keys.set(key, run) }
      setTitle(): void {}
      open(): void {
        shown.el = this.contentEl
        ;(this as unknown as { onOpen(): void }).onOpen()
      }
      close(): void {}
    }
  }
})

const { openSnapshotView } = await import('./SnapshotViewModal')

const line = (id: string, actual: number, deviation: number, over: Partial<SnapshotProject> = {}): SnapshotProject => ({
  id,
  title: id,
  parentId: '',
  actual,
  expected: actual - deviation,
  deviation,
  state: 'on-track',
  lagState: 'on-track',
  baseline: 1,
  finish: '2026-02-01',
  forecast: '2026-02-01',
  rollup: 'weight',
  defaultTaskWeight: 1,
  progressCeiling: 90,
  attentionLag: 5,
  delayedLag: 10,
  attentionDays: false,
  delayedDays: false,
  ...over
})
const week = (n: number, projects: SnapshotProject[], over: Partial<SnapshotRef> = {}): SnapshotRef => ({
  id: `w${n}`,
  path: `w${n}.md`,
  projectId: 'root',
  date: `2026-01-0${n}`,
  createdAt: '',
  note: '',
  projects,
  milestones: [],
  ...over
})

describe('a saved week', () => {
  const weeks = [
    week(1, [line('root', 20, 0)]),
    week(2, [line('root', 26, -3, { forecast: '2026-02-04' }), line('added', 10, 0, { parentId: 'root' })], {
      note: 'Short of people',
      milestones: [
        { id: 'm', title: 'Gate', projectId: 'added', planned: '2026-01-10', forecast: '2026-01-12', done: false }
      ]
    })
  ]
  const refs = ['root', 'added'].map((id) => ({ id })) as ProjectRef[]
  const openAsMarkdown = vi.fn(() => Promise.resolve())
  const leaf = {} as WorkspaceLeaf
  const texts = (selector: string) => [...shown.el.querySelectorAll(selector)].map((el) => el.textContent)

  beforeEach(() => {
    setLocale('zh')
    const index = {
      projectRefs: () => refs,
      snapshotsOf: ({ id }: ProjectRef) => weeks.filter(({ projects }) => projects.some((entry) => entry.id === id))
    }
    openSnapshotView({ app: {}, index, openAsMarkdown } as unknown as PMPlugin, {
      ref: refs[0],
      snapshotId: 'w2',
      leaf
    })
  })

  it('shows the figures against the week before, late milestones and the note', () => {
    expect(texts('.pm-week-figure-note')).toEqual(['较上次 +6%', '计划基线 v1', '较上次 −3%', '晚 3 天'])
    expect(texts('.pm-week-stone-late')).toEqual(['晚 2 天'])
    expect(texts('.pm-week-note')).toEqual(['Short of people'])
  })

  it('steps between weeks and stops at either end', () => {
    shown.keys.get('ArrowRight')?.()
    expect(texts('.pm-week-name')).toEqual(['root', 'added'])
    shown.keys.get('ArrowLeft')?.()
    shown.keys.get('ArrowLeft')?.()
    expect(texts('.pm-week-name')).toEqual(['root'])
    expect(texts('.pm-week-note')).toEqual([])
  })

  it('shows another project on a click, with its own weeks', () => {
    shown.el.querySelectorAll<HTMLElement>('.pm-week-row')[1].click()
    expect(texts('.pm-week-project')).toEqual(['added'])
    expect(texts('.pm-week-nav .pm-card-note')).toEqual(['第 1 份，共 1 份'])
  })

  it('opens the note only from its button, in the page underneath', () => {
    expect(openAsMarkdown).not.toHaveBeenCalled()
    shown.el.querySelector<HTMLElement>('.pm-week-foot button')?.click()
    expect(openAsMarkdown).toHaveBeenCalledWith('w2.md', leaf)
  })
})
