import {
  type PlanStatus,
  locale,
  deviationText,
  formatDateLong,
  percentText,
  planStateLabel,
  t,
  thresholdsText,
  tn
} from '@dotpm/core'
import { type Report, type ReportChange, type ReportProject, type ReportTask, STATE_COLORS } from './reportData'

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const STYLE = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { max-width: 860px; margin: 0 auto; padding: 32px 24px; background: #fff; color: #202124;
  font: 14px/1.6 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; }
h1 { margin: 0; font-size: 24px; line-height: 1.3; }
h2 { margin: 28px 0 8px; font-size: 16px; break-after: avoid; }
p { margin: 0 0 8px; }
.sub, .note { color: #5f6368; }
.note { margin-top: 8px; font-size: 12px; }
.figures { display: flex; flex-wrap: wrap; gap: 12px 40px; margin: 20px 0 12px; padding: 12px 16px;
  border: 1px solid #dadce0; border-radius: 8px; break-inside: avoid; }
.figures dt { font-size: 12px; color: #5f6368; }
.figures dd { margin: 0; font-size: 18px; font-weight: 600; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 6px 12px 6px 0; border-bottom: 1px solid #e8eaed; text-align: left; vertical-align: top; }
th { font-size: 12px; font-weight: 500; color: #5f6368; white-space: nowrap; }
td.fit { white-space: nowrap; }
tr { break-inside: avoid; }
thead { display: table-header-group; }
.state { font-weight: 600; white-space: nowrap; }
.bar { display: inline-block; width: 72px; height: 6px; margin-right: 8px; border-radius: 3px; background: #e8eaed; vertical-align: 2px; overflow: hidden; }
.bar i { display: block; height: 100%; background: #5b7fb5; }
ul { margin: 0; padding-left: 20px; }
li { margin: 4px 0; break-inside: avoid; }
@media print { body { max-width: none; padding: 0; font-size: 12.5px; } h2 { margin-top: 20px; } th, td { padding-top: 4px; padding-bottom: 4px; } }
@media (max-width: 600px) { body { padding: 20px 14px; } .wide { overflow-x: auto; } }
`

const state = (value: PlanStatus): string =>
  `<span class="state" style="color:${STATE_COLORS[value ?? 'none']}">${escape(planStateLabel(value))}</span>`

const percent = (value: number | null): string => (value === null ? '—' : escape(percentText(value)))

const deviation = (project: ReportProject): string =>
  project.deviation === null ? '—' : escape(deviationText(project.deviation, project))

const points = (value: number | null): string =>
  value === null ? '—' : value === 0 ? '0' : `${value > 0 ? '+' : '−'}${Math.abs(value)}%`

const day = (date: string): string => escape(formatDateLong(date) || '—')

function table(head: string[], rows: string[][]): string {
  const cells = (tag: string, row: string[]): string => row.map((cell) => `<${tag}>${cell}</${tag}>`).join('')
  const body = rows.map((row) => `<tr>${cells('td', row)}</tr>`).join('\n')
  return `<div class="wide"><table><thead><tr>${cells('th', head.map(escape))}</tr></thead><tbody>\n${body}\n</tbody></table></div>`
}

const section = (title: string, body: string): string => (body ? `<h2>${escape(title)}</h2>\n${body}\n` : '')

const list = (items: string[]): string =>
  items.length ? `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : ''

function comparison(report: Report): string {
  const { projects } = report
  const compared = projects.some((project) => project.points !== null)
  if (projects.length < 2) return ''
  const rows = projects.map((project) => {
    const bar = `<span class="bar"><i style="width:${Math.min(Math.max(project.actual ?? 0, 0), 100)}%"></i></span>`
    const indent = Math.max(project.depth - 1, 0) * 16
    const name = `<span style="padding-left:${indent}px">${escape(project.title)}${project.ownThresholds ? ' *' : ''}</span>`
    return [
      name,
      `${bar}${percent(project.actual)}`,
      ...(compared ? [points(project.points)] : []),
      project.deviation === null ? '—' : percent(project.expected),
      deviation(project),
      state(project.state),
      day(project.forecast)
    ]
  })
  const head = [
    t('common.project'),
    t('plan.actual'),
    ...(compared ? [t('report.sinceLast')] : []),
    t('plan.expected'),
    t('plan.deviation'),
    t('plan.state'),
    t('plan.expectedFinish')
  ]
  return table(head, rows.slice(1)) + thresholdNote(report)
}

/** States are told apart by limits, so where they differ between projects, the report says how. */
function thresholdNote({ projects, overall }: Report): string {
  const own = projects.filter((project) => project.ownThresholds)
  if (!own.length) return ''
  const each = own.map((project) => `${project.title}: ${thresholdsText(project)}`).join('; ')
  return `<p class="note">* ${escape(t('report.thresholdNote', { projects: each, general: thresholdsText(overall) }))}</p>`
}

function tasks(entries: ReportTask[], dateLabel: string, projects: boolean): string {
  if (!entries.length) return ''
  const head = [t('plan.task'), ...(projects ? [t('common.project')] : []), dateLabel]
  return table(
    head,
    entries.map((entry) => [escape(entry.title), ...(projects ? [escape(entry.project)] : []), day(entry.date)])
  )
}

function changed(entries: ReportChange[], projects: boolean): string {
  if (!entries.length) return ''
  const head = [t('plan.task'), ...(projects ? [t('common.project')] : []), t('report.change')]
  return table(
    head,
    entries.map(({ kind, title, project, from, date }) => [
      escape(title),
      ...(projects ? [escape(project)] : []),
      escape(
        kind === 'late'
          ? t('report.nowLate', { date: formatDateLong(date) })
          : t('report.nowMoved', { from: formatDateLong(from), to: formatDateLong(date) })
      )
    ])
  )
}

/** One file with nothing to load and nothing to run, so it reads the same for whoever gets it. */
export function renderReportHtml(report: Report): string {
  const { overall } = report
  const several = report.projects.length > 1
  const title = t('report.fileTitle', { title: report.title })
  const figures: [string, string][] = [
    [t('plan.state'), state(overall.state)],
    [t('plan.actual'), percent(overall.actual)],
    ...(overall.deviation === null
      ? []
      : ([
          [t('plan.expected'), percent(overall.expected)],
          [t('plan.deviation'), deviation(overall)]
        ] as [string, string][])),
    ...(overall.forecast ? ([[t('plan.expectedFinish'), day(overall.forecast)]] as [string, string][]) : [])
  ]
  const milestones = report.milestones.map((milestone) => [
    escape(milestone.title),
    ...(several ? [escape(milestone.project)] : []),
    day(milestone.date),
    day(milestone.forecast),
    escape(
      [
        milestone.done ? t('report.reached') : milestone.late ? '' : t('report.onSchedule'),
        milestone.late ? tn('plan.daysLate', milestone.late) : ''
      ]
        .filter(Boolean)
        .join(' · ')
    )
  ])
  const milestoneHead = [
    t('plan.keyMilestone'),
    ...(several ? [t('common.project')] : []),
    t('report.planned'),
    t('plan.expectedFinish'),
    t('plan.state')
  ]
  const range = t('report.period', { from: formatDateLong(report.from), to: formatDateLong(report.date) })
  return `<!DOCTYPE html>
<html lang="${escape(locale())}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(title)} ${escape(report.date)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p class="sub">${escape(range)}</p>
<h2>${escape(t('report.conclusion'))}</h2>
${report.conclusion.map((line) => `<p>${escape(line)}</p>`).join('\n')}
<dl class="figures">${figures.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>${
    overall.byDate ? `\n<p class="sub">${escape(tn('progress.byDateCount', overall.byDate))}</p>` : ''
  }
${section(t('report.projects'), comparison(report))}${section(
    t('report.milestones'),
    milestones.length ? table(milestoneHead, milestones) : ''
  )}${section(t('report.changes'), changed(report.changes, several))}${section(t('report.done'), tasks(report.done, t('report.finishedOn'), several))}${section(
    t('report.ahead', { date: formatDateLong(report.next) }),
    tasks(report.ahead, t('report.dueOn'), several)
  )}${section(t('report.risks'), list(report.risks))}${section(t('report.needs'), list(report.needs))}</body>
</html>
`
}
