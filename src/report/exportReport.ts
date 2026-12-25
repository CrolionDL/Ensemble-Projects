import { type App, Notice, Platform } from 'obsidian'
import { sanitizeFileName, t } from '@dotpm/core'
import { type ProjectRef, ensureFolder, findIgnoringCase, projectReportFolder } from '#store'
import { htmlToPdf } from './pdf'
import type { Report } from './reportData'
import { renderReportHtml } from './reportHtml'

/** Writes a report as a new file in the project's `_reports` folder, never over an earlier one. */
export async function exportReport(
  { app }: { app: App },
  ref: ProjectRef,
  report: Report,
  format: 'html' | 'pdf'
): Promise<string> {
  const html = renderReportHtml(report)
  let pdf: ArrayBuffer | null = null
  if (format === 'pdf') {
    try {
      pdf = await htmlToPdf(html)
    } catch (e) {
      // The same report, which any browser can print to a PDF.
      console.error('Ensemble Projects: the PDF could not be made', e)
      new Notice(t('report.pdfFailed'), 10_000)
    }
  }
  const folder = projectReportFolder(app, ref.path)
  await ensureFolder(app, folder)
  const title = sanitizeFileName(t('report.fileTitle', { title: report.title }))
    .slice(0, 80)
    .trim()
  const base = `${folder}/${title} ${report.date}`
  const extension = pdf ? 'pdf' : 'html'
  let path = `${base}.${extension}`
  for (let n = 2; findIgnoringCase(app, path); n++) path = `${base} ${n}.${extension}`
  if (pdf) await app.vault.createBinary(path, pdf)
  else await app.vault.create(path, html)
  new Notice(t('export.saved', { path }))
  if (Platform.isDesktopApp) {
    await (app as App & { openWithDefaultApp?: (path: string) => Promise<void> }).openWithDefaultApp?.(path)
  }
  return path
}
