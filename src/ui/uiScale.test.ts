// @vitest-environment happy-dom
import '@dotpm/ui/dom-shim'
import { afterEach, describe, expect, it } from 'vitest'
import type { App } from 'obsidian'
import { HEADER_HEIGHT, ROW_HEIGHT } from '@dotpm/ui'
import { scaleCss } from '../../scripts/scale-css.mjs'
import { applyUiScale, clearUiScale, stepUiScale } from './uiScale'

const starting = { workspace: { layoutReady: false } } as unknown as App

afterEach(() => {
  clearUiScale(starting)
})

describe('interface size', () => {
  it('sizes the stylesheet and the timeline together, before any pane exists', () => {
    applyUiScale(starting, 150)
    expect(activeDocument.body.style.getPropertyValue('--pm-scale')).toBe('1.5')
    expect([ROW_HEIGHT, HEADER_HEIGHT]).toEqual([51, 84])
    clearUiScale(starting)
    expect([ROW_HEIGHT, HEADER_HEIGHT]).toEqual([34, 56])
  })

  it('ignores a size it does not offer', () => {
    applyUiScale(starting, 9000)
    expect(ROW_HEIGHT).toBe(34)
  })

  it('steps between the sizes and stops at either end', () => {
    expect([stepUiScale(120, 1), stepUiScale(160, 1), stepUiScale(80, -1)]).toEqual([130, 160, 80])
  })

  it('scales lengths but not hairlines, query conditions or addresses', () => {
    expect(scaleCss('  padding: 4px -6px;')).toBe(
      '  padding: calc(4px * var(--pm-scale, 1)) calc(-6px * var(--pm-scale, 1));'
    )
    for (const line of ['  border: 1px solid;', '@media (max-width: 600px) {', '  mask: url(a-12px.svg);']) {
      expect(scaleCss(line)).toBe(line)
    }
  })
})
