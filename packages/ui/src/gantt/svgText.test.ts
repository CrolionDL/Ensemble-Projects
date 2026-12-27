// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_STATUSES, type GanttGranularity, makeTask, today } from '@dotpm/core'
import { svgEl } from '#dom'
import { arrowPath, drawMilestoneLabels, drawTaskBar, placeLabel } from './bars'
import { type GanttCanvas, renderTodayLine, ruleAt } from './canvas'
import { renderTimelineHeader } from './header'
import { buildTimelineConfig, dateToX, headerBands, setUiScale } from './TimelineConfig'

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

    drawMilestoneLabels(canvas, DEFAULT_STATUSES, [{ task: milestone, depth: 0, row: 0 }])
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

  it.each(['day', 'week', 'month', 'quarter', 'year'] as const)(
    'keeps bars inside the lines around them by %s',
    (by) => {
      const { cfg, ...rest } = canvasFor(by)
      const canvas = { ...rest, cfg }
      for (let at = 0; at < 40; at++) {
        for (const days of [0, 1, 4]) {
          const start = cfg.startDate.add({ days: at })
          const due = start.add({ days })
          const span = { start: start.toString(), due: due.toString() }
          const bar = drawTaskBar(canvas.svgEl, canvas, DEFAULT_STATUSES, makeTask(span), 0, '#888888')
          let line = due.add({ days: 1 })
          while (!ruleAt(cfg, line)) line = line.add({ days: 1 })
          expect(bar && bar.x + bar.width).toBeLessThan(dateToX(cfg, line))
          expect(bar?.width).toBeGreaterThan(1)
        }
      }
    }
  )

  it('leads an arrow in from the left even where the next task starts as the last one ends', () => {
    const legs = (path: string): number[] => [...path.matchAll(/[ML] (-?[\d.]+)/g)].map((match) => Number(match[1]))
    // Right of the first task, back past the start of the second, and in.
    const tight = legs(arrowPath(100, 20, 100, 60))
    expect(Math.max(...tight)).toBeGreaterThan(100)
    expect(Math.min(...tight)).toBeLessThan(100)
    expect(tight.at(-1)).toBe(100)
    const roomy = legs(arrowPath(100, 20, 200, 60))
    expect([Math.min(...roomy), Math.max(...roomy)]).toEqual([100, 200])
  })

  it('keeps a milestone label over its day, or moves it just clear of what is there', () => {
    expect(placeLabel(200, 60, [])).toBe(200)
    expect(placeLabel(200, 60, [[100, 180]])).toBe(216)
    expect(placeLabel(200, 60, [[190, 260]])).toBe(154)
    expect(placeLabel(10, 60, [])).toBeNull()
    expect(placeLabel(200, 60, [[0, 400]])).toBeNull()
  })

  it('never draws milestone labels over a month or one another', () => {
    const milestones = ['2026-12-01', '2026-12-02', '2026-12-02', '2027-01-01'].map((due, i) =>
      makeTask({ id: `m${i}`, title: '支付方案评审', type: 'milestone', due })
    )
    const cfg = buildTimelineConfig(milestones, 'week')
    const canvas: GanttCanvas = { svgEl: svgEl('svg'), headerSvgEl: svgEl('svg'), cfg, weekLabel: 'weekNumber' }
    renderTimelineHeader(canvas)
    drawMilestoneLabels(
      canvas,
      DEFAULT_STATUSES,
      milestones.map((entry) => ({ task: entry, depth: 0, row: 0 }))
    )
    const extents = Array.from(
      canvas.headerSvgEl.querySelectorAll('.pm-gantt-header-month-top, .pm-gantt-milestone-label'),
      (el) => {
        const x = Number(el.getAttribute('x'))
        const width = (el.textContent ?? '').length * 5
        return el.getAttribute('text-anchor') === 'middle' ? [x - width, x + width] : [x, x + width]
      }
    ).sort((a, b) => a[0] - b[0])
    expect(canvas.headerSvgEl.querySelectorAll('.pm-gantt-milestone-label').length).toBeGreaterThan(1)
    for (let i = 1; i < extents.length; i++) expect(extents[i][0]).toBeGreaterThanOrEqual(extents[i - 1][1])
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

describe("today's mark", () => {
  it.each(['day', 'week', 'month', 'quarter', 'year'] as const)('sits in the middle of today in the %s view', (g) => {
    const now = today()
    const near = makeTask({ start: now.subtract({ days: 20 }).toString(), due: now.add({ days: 20 }).toString() })
    const canvas = { ...canvasFor(g), cfg: buildTimelineConfig([near], g) }
    renderTodayLine(canvas, 500)
    const middle = (dateToX(canvas.cfg, now) + dateToX(canvas.cfg, now.add({ days: 1 }))) / 2
    expect(Number(canvas.svgEl.querySelector('.pm-gantt-today-line')?.getAttribute('x1'))).toBeCloseTo(middle)
    const points = canvas.headerSvgEl.querySelector('.pm-gantt-today-diamond')?.getAttribute('points') ?? ''
    const ys = points.split(' ').map((point) => Number(point.split(',')[1]))
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(headerBands().top.midY)
  })

  it('is never covered by the name of a milestone due today', () => {
    const now = today()
    const due = makeTask({ id: 'n', title: '支付方案评审', type: 'milestone', due: now.toString() })
    const canvas = { ...canvasFor('week'), cfg: buildTimelineConfig([due], 'week') }
    renderTimelineHeader(canvas)
    drawMilestoneLabels(canvas, DEFAULT_STATUSES, [{ task: due, depth: 0, row: 0 }])
    const label = canvas.headerSvgEl.querySelector('.pm-gantt-milestone-label')
    const middle = (dateToX(canvas.cfg, now) + dateToX(canvas.cfg, now.add({ days: 1 }))) / 2
    if (label) expect(Math.abs(Number(label.getAttribute('x')) - middle)).toBeGreaterThan(30)
  })
})
