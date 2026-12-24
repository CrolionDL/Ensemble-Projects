import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '../i18n'
import { type Baseline, hydrateBaseline, serializeBaseline } from './Baseline'
import { parseFrontmatter } from './YamlParser'

const baseline: Baseline = {
  id: 'b1',
  projectId: 'p1',
  version: 2,
  date: '2026-01-10',
  reason: '客户推迟联调\n"二期"另排',
  createdAt: '2026-01-10T08:00:00.000Z',
  tasks: [
    { id: 't1', title: '接口 | 定义', type: 'task', start: '2026-01-01', due: '2026-01-10', key: false },
    { id: 't2', title: '方案评审', type: 'milestone', start: '', due: '2026-01-20', key: true }
  ]
}

describe('baseline notes', () => {
  afterEach(() => setLocale('en'))

  it('read back as they were written', () => {
    for (const entry of [baseline, { ...baseline, reason: '', tasks: [] }]) {
      const parsed = parseFrontmatter(serializeBaseline(entry, '支付'))
      expect(parsed.kind === 'frontmatter' && hydrateBaseline(parsed.frontmatter, 'x')).toEqual(entry)
    }
  })

  it('can be read without the plugin', () => {
    setLocale('zh')
    const body = serializeBaseline(baseline, '支付')
    expect(body).toContain('# 支付：基线 v2')
    expect(body).toContain('- 原因: 客户推迟联调 "二期"另排')
    expect(body).toContain('| 接口 \\| 定义 | 2026-01-01 | 2026-01-10 |  |')
    expect(body).toContain('| 方案评审 |  | 2026-01-20 | 是 |')
  })

  it('are refused without a project or a version, and lose only the entries that are broken', () => {
    expect(hydrateBaseline({ version: 1 }, 'x')).toBeNull()
    expect(hydrateBaseline({ projectId: 'p', version: '1' }, 'x')).toBeNull()
    expect(hydrateBaseline({ projectId: 'p', version: 1, tasks: [null, {}, { id: 't', due: 'soon' }] }, 'x')).toEqual({
      id: 'x',
      projectId: 'p',
      version: 1,
      date: '',
      reason: '',
      createdAt: '',
      tasks: [{ id: 't', title: 't', type: 'task', start: '', due: '', key: false }]
    })
  })
})
