// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_STATUSES, type GanttGranularity, makeTask } from '@dotpm/core'
import { svgEl } from '#dom'
import { drawMilestoneLabels, drawTaskBar } from './bars'
import type { GanttCanvas } from './canvas'
import { renderTimelineHeader } from './header'
import { buildTimelineConfig, headerBands, setUiScale } from './TimelineConfig'

const ROOT = join(import.meta.dirname, '../../../..')

function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith(extension) && !path.includes('node_modules'))
    .map((path) => join(dir, path))
}

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

const task = makeTask({
  id: 'a',
  title: '订单接口定义 API',
  start: '2026-12-01',
  due: '2027-01-20',
  recurrence: { interval: 'weekly', every: 1 }
})
const milestone = makeTask({ id: 'm', title: '评审', type: 'milestone', due: '2026-12-20' })

function canvasFor(granularity: GanttGranularity): GanttCanvas {
  const cfg = buildTimelineConfig([task, milestone], granularity)
  return { svgEl: svgEl('svg'), headerSvgEl: svgEl('svg'), cfg, weekLabel: 'weekNumber' }
}

const middles = (texts: Iterable<Element>): number[] => [
  ...new Set(Array.from(texts, (el) => Number(el.getAttribute('y'))))
]

describe('text in the timeline', () => {
  afterEach(() => setUiScale(1))

  it.each([0.8, 1, 1.2, 1.6])('sits on the middle of its bar or header row at size %s', (scale) => {
    setUiScale(scale)
    const canvas = canvasFor('week')
    const bar = drawTaskBar(canvas.svgEl, canvas, DEFAULT_STATUSES, task, 0, '#888888', 'Ann, 40%')
    const texts = [...(bar?.barGroup.querySelectorAll('text') ?? [])]
    expect(texts.map((el) => el.getAttribute('class'))).toEqual([
      'pm-gantt-bar-icon',
      'pm-gantt-bar-aside',
      'pm-gantt-bar-label'
    ])
    expect(middles(texts)).toEqual([bar && bar.y + bar.height / 2])

    drawMilestoneLabels(canvas, DEFAULT_STATUSES, [{ task: milestone, depth: 0 }])
    expect(middles(canvas.headerSvgEl.querySelectorAll('text'))).toEqual([headerBands().top.midY])

    for (const granularity of ['day', 'week', 'month', 'quarter', 'year'] as const) {
      const header = canvasFor(granularity)
      renderTimelineHeader(header)
      const { top, bottom } = headerBands()
      const drawn = middles(header.headerSvgEl.querySelectorAll('text'))
      expect(drawn).toHaveLength(2)
      expect(drawn).toEqual(expect.arrayContaining([top.midY, bottom.midY]))
    }
  })

  it('is only ever drawn by svgText, which does the centering', () => {
    const sources = ['packages/ui/src', 'packages/viewer/src', 'src'].flatMap((dir) => filesUnder(dir, '.ts'))
    const drawing = sources.filter((path) => !path.endsWith('.test.ts') && /svgEl\(\s*'text'/.test(read(path)))
    expect(drawing).toEqual(['packages/ui/src/dom.ts'])
    const nudged = sources.filter((path) => /midY:[^,}\n]*[+-]/.test(read(path).replaceAll(/midY: \(split.*/g, '')))
    expect(nudged).toEqual([])
  })

  it('is not centered a second time by the stylesheet', () => {
    const sheets = [...filesUnder('src/styles', '.css'), ...filesUnder('packages/viewer/src', '.css')]
    expect(sheets.filter((path) => /(dominant|alignment)-baseline|baseline-shift/.test(read(path)))).toEqual([])
  })
})
