/**
 * Writes made-up projects into a test vault, for trying out what a real one has too little of:
 * milestones close together, waiting tasks, custom fields of every type, a heatmap with weeks
 * behind it.
 *
 *   node scripts/acceptance-data.mjs <vault> [folder]
 *
 * Dates count from today. It only adds: a project that is there already is left as it is.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'tsdown'
import { parse, stringify } from 'yaml'

const [vault, folder = '验收数据'] = process.argv.slice(2)
if (!vault || !existsSync(join(vault, '.obsidian'))) throw new Error('Name the test vault to write to')
const root = join(vault, folder)

// The plugin's own writers, so that the notes are the ones it would have written.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(repo, '.cache/acceptance')
await build({
  config: false,
  cwd: join(repo, 'packages/core'),
  entry: { core: 'src/index.ts' },
  format: 'esm',
  outDir,
  dts: false,
  deps: { alwaysBundle: [/./] },
  logLevel: 'error'
})
const core = await import(pathToFileURL(join(outDir, 'core.mjs')).href)
core.setYamlCodec({ parse, stringify })
core.setLocale('zh')

const now = new Date()
const day = (offset) =>
  new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)).toISOString().slice(0, 10)
const createdAt = now.toISOString()
const files = new Map()
const quote = JSON.stringify
const link = (title) => quote(`[[${title}|${title}]]`)

const PEOPLE = ['张经理', '李经理', '王经理']
const HEAD = { id: 'accept-root', title: '验收总项目', color: '#7a6fc2' }

// offsets are days from today; `after` names the tasks waited for
const projects = [
  {
    id: 'accept-stones',
    title: '里程碑样例',
    color: '#4f8fd9',
    tasks: [
      { title: '需求确认', start: -40, due: -21, progress: 100, status: 'done' },
      { title: '总体设计', start: -20, due: 1, progress: 80, status: 'in-progress' },
      { title: '接口设计', start: -10, due: 3, progress: 60, status: 'in-progress' },
      { title: '环境搭建', start: -12, due: -2, progress: 100, status: 'done' },
      { title: '联调测试', start: 5, due: 25, progress: 0, status: 'todo' },
      { title: '需求评审通过', stone: true, due: -20, status: 'done', after: ['需求确认'] },
      { title: '样机演示', stone: true, due: -3, status: 'todo' },
      { title: '总体方案评审', stone: true, key: true, due: 3, status: 'todo', after: ['总体设计', '接口设计'] },
      { title: '联调环境就绪', stone: true, due: 4, status: 'todo', after: ['环境搭建'] },
      { title: '客户确认总体方案与接口范围', stone: true, key: true, due: 5, status: 'todo', after: ['总体方案评审'] },
      { title: '内部演示', stone: true, due: 6, status: 'todo' },
      { title: '联调完成', stone: true, due: 25, status: 'todo', after: ['联调测试'] },
      { title: '正式交付', stone: true, key: true, due: 40, status: 'todo', after: ['联调完成'] }
    ]
  },
  {
    id: 'accept-steady',
    title: '正常样例',
    color: '#3fa796',
    tasks: [
      { title: '方案编写', start: -60, due: -20, progress: 100, status: 'done' },
      { title: '方案细化', start: -20, due: 19, progress: 60, status: 'in-progress' },
      { title: '方案落地', start: 20, due: 50, progress: 0, status: 'todo' }
    ]
  },
  {
    id: 'accept-late',
    title: '延期样例',
    color: '#cc6666',
    tasks: [
      { title: '数据整理', start: -60, due: -10, progress: 70, status: 'in-progress' },
      { title: '数据迁移', start: -20, due: 19, progress: 10, status: 'in-progress' },
      { title: '数据核对', start: 20, due: 50, progress: 0, status: 'todo' }
    ]
  },
  {
    id: 'accept-fields',
    title: '字段样例',
    color: '#c98a3c',
    fields: [
      { id: 'f-owner', name: '对接人', type: 'person' },
      { id: 'f-stage', name: '所处阶段', type: 'select', options: ['方案', '开发', '测试'] },
      { id: 'f-hours', name: '预计工时', type: 'number' },
      { id: 'f-signed', name: '签收日期', type: 'date' },
      { id: 'f-spec', name: '规格链接', type: 'url' },
      { id: 'f-paid', name: '已付款', type: 'checkbox' },
      { id: 'f-systems', name: '涉及系统', type: 'multiselect', options: ['订单', '支付', '库存'] },
      { id: 'f-notes', name: '补充说明', type: 'text' },
      { id: 'f-code', name: '合同编号', type: 'text' }
    ],
    tasks: [
      {
        title: '字段全部填写',
        start: -5,
        due: 20,
        progress: 40,
        status: 'in-progress',
        weight: 2,
        values: {
          'f-owner': '李经理',
          'f-stage': '开发',
          'f-hours': 24,
          'f-signed': day(15),
          'f-spec':
            'https://example.com/docs/projects/acceptance/specification/interface-list-and-field-definitions?version=3',
          'f-paid': true,
          'f-systems': ['订单', '库存'],
          'f-notes':
            '这是一段较长的说明，用来确认文字会占满整行并自动换行，不会把旁边的字段挤出窗口，也不会出现横向滚动条。',
          'f-code': 'HT-001'
        }
      },
      { title: '字段全部留空', start: 20, due: 28, progress: 0, status: 'todo', after: ['字段全部填写'] },
      { title: '字段样例验收', stone: true, due: 30, status: 'todo', after: ['字段全部填写', '字段全部留空'] }
    ]
  },
  { id: 'accept-long', title: '长表样例', color: '#8a7fb5', alone: true, tasks: longTable() }
]

/** Rows of every height, enough of them to scroll: long names, several tags, badges, subtasks. */
function longTable() {
  const statuses = ['todo', 'in-progress', 'done']
  const tags = [['后端'], ['前端', '验收'], [], ['后端', '数据', '接口', '性能', '安全'], ['前端']]
  return Array.from({ length: 60 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    const stone = i % 12 === 7
    const long = i % 5 === 3 ? '：这个名称特意写得很长，用来确认它会横向换行显示，不会被旁边的标签挤成竖排' : ''
    return {
      title: `长表${stone ? '里程碑' : '任务'} ${n}${long}`,
      start: 16 + i,
      due: 20 + i,
      status: statuses[i % 3],
      progress: [0, 40, 100][i % 3],
      stone,
      key: i % 24 === 7,
      tags: tags[i % tags.length],
      under:
        i % 10 === 1 || i % 10 === 2 ? `长表任务 ${String(Math.floor(i / 10) * 10 + 1).padStart(2, '0')}` : undefined
    }
  })
}

function projectNote({ id, title, color, tasks = [], fields = [] }, parent) {
  return `---
pm-project: true
id: ${quote(id)}
title: ${quote(title)}
color: ${quote(color)}
icon: "🧪"
taskIds: [${tasks
    .filter((task) => !task.under)
    .map((task) => link(task.title))
    .join(', ')}]
${parent ? `parent: ${quote(`[[${folder}/${parent}/${parent}]]`)}\n` : ''}customFields: ${JSON.stringify(fields)}
teamMembers: ${JSON.stringify(PEOPLE)}
savedViews: []
createdAt: ${quote(createdAt)}
updatedAt: ${quote(createdAt)}
---

# ${title}

虚构数据，仅用于验收。
`
}

const taskId = (project, task) => `${project.id}-${project.tasks.indexOf(task) + 1}`

function taskNote(project, task, n) {
  const start = task.stone ? '' : day(task.start)
  const extra = [
    task.key && 'keyMilestone: true',
    task.weight && `progressWeight: ${task.weight}`,
    task.values && `customFields: ${JSON.stringify(task.values)}`,
    task.status === 'done' && `completed: ${quote(day(Math.min(task.due, 0)))}`
  ].filter(Boolean)
  return `---
pm-task: true
projectId: ${link(project.title)}
parentId: ${task.under ? link(task.under) : ''}
id: ${quote(taskId(project, task))}
title: ${quote(task.title)}
type: ${task.stone ? '"milestone"' : task.under ? '"subtask"' : '"task"'}
status: ${quote(task.status)}
priority: "medium"
start: ${quote(start)}
due: ${quote(day(task.due))}
progress: ${task.progress ?? (task.status === 'done' ? 100 : 0)}
assignees: [${quote(PEOPLE[n % PEOPLE.length])}]
tags: ${JSON.stringify(task.tags ?? ['验收'])}
subtaskIds: [${project.tasks
    .filter((other) => other.under === task.title)
    .map((other) => link(other.title))
    .join(', ')}]
dependencies: [${(task.after ?? []).map(link).join(', ')}]
createdAt: ${quote(createdAt)}
updatedAt: ${quote(createdAt)}
${extra.map((line) => `${line}\n`).join('')}---

Project: ${link(project.title).slice(1, -1)}
`
}

files.set(`${HEAD.title}/${HEAD.title}.md`, projectNote(HEAD))
const BASELINE_DAY = day(-77)
for (const project of [{ ...HEAD, tasks: [] }, ...projects]) {
  if (project.id !== HEAD.id)
    files.set(`${project.title}/${project.title}.md`, projectNote(project, project.alone ? '' : HEAD.title))
  project.tasks.forEach((task, n) => files.set(`${project.title}/_tasks/${task.title}.md`, taskNote(project, task, n)))
  const baseline = {
    id: `${project.id}-v1`,
    projectId: project.id,
    version: 1,
    date: BASELINE_DAY,
    reason: '',
    createdAt,
    tasks: project.tasks.map((task) => ({
      id: taskId(project, task),
      title: task.title,
      type: task.stone ? 'milestone' : 'task',
      start: task.stone ? '' : day(task.start),
      due: day(task.due),
      key: task.key === true
    }))
  }
  files.set(
    `${project.title}/_baselines/${project.title} v1 ${BASELINE_DAY}.md`,
    core.serializeBaseline(baseline, project.title)
  )
}

/**
 * Points ahead or behind, from 10 weeks ago to last week. A gap is a week nobody saved. This
 * week is left out, for saving one to be tried.
 */
const WEEKS = {
  'accept-stones': [2, 1, 0, -3, null, -6, -7, -4, -2, 1],
  'accept-steady': [0, 1, 2, 1, null, 3, 2, 4, 3, 2],
  'accept-late': [0, -2, -4, -6, null, -8, -11, -13, -16, -19]
}
const LIMITS = { attentionLag: 5, delayedLag: 10, attentionDays: false, delayedDays: false }
const RULES = { rollup: 'weight', defaultTaskWeight: 1, progressCeiling: 90 }
const judge = (gap) => (gap <= -LIMITS.delayedLag ? 'delayed' : gap <= -LIMITS.attentionLag ? 'attention' : 'on-track')

/** Projects with weeks behind them. The others came later. */
const tracked = projects.filter(({ id }) => id in WEEKS)

/** How the week went, for those that had something to say. Counted from 10 weeks ago. */
const NOTES = {
  5: '接口联调比预期慢，已增加一人支持。',
  9: '数据迁移的历史数据质量较差，需要人工核对。\n下周一和客户确认处理口径。'
}

/** The key milestones as that week saw them: later and later, the closer it got. */
const keyStones = (week) =>
  projects[0].tasks
    .filter((task) => task.key)
    .map((task, n) => ({
      id: taskId(projects[0], task),
      title: task.title,
      projectId: projects[0].id,
      planned: day(task.due),
      forecast: day(task.due + (n === 0 ? Math.max(0, week - 5) : 0)),
      done: false
    }))

function snapshotNote(date, expected, gaps, week) {
  const line = (project, parentId, gap) => ({
    id: project.id,
    title: project.title,
    parentId,
    actual: expected + gap,
    expected,
    deviation: gap,
    state: judge(gap),
    lagState: judge(gap),
    baseline: 1,
    finish: day(50),
    forecast: day(50),
    ...RULES,
    ...LIMITS
  })
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
  const snapshot = {
    id: `accept-week-${week + 1}`,
    projectId: HEAD.id,
    date,
    createdAt: `${date}T10:00:00.000Z`,
    note: NOTES[week] ?? '',
    projects: [line(HEAD, '', mean), ...tracked.map((project, i) => line(project, HEAD.id, gaps[i]))],
    milestones: keyStones(week)
  }
  return core.serializeSnapshot(snapshot, HEAD.title)
}

for (let week = 0; week < 10; week++) {
  const gaps = tracked.map(({ id }) => WEEKS[id][week])
  if (gaps.includes(null)) continue
  const date = day((week - 10) * 7)
  files.set(`${HEAD.title}/_snapshots/${HEAD.title} ${date}.md`, snapshotNote(date, 22 + week * 4, gaps, week))
}

const there = new Set([HEAD, ...projects].map(({ title }) => title).filter((title) => existsSync(join(root, title))))
let written = 0
for (const [path, content] of files) {
  if (there.has(path.split('/')[0])) continue
  written++
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content, { flag: 'wx' })
}
console.log(`${written} notes -> ${root}`)
