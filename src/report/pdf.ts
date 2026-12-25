import { Platform } from 'obsidian'

/** What this uses of Electron's `<webview>`, a page of its own that can print itself to a file. */
interface PrintingPage extends HTMLElement {
  src: string
  printToPDF(options: { pageSize: string; printBackground: boolean; preferCSSPageSize: boolean }): Promise<Uint8Array>
}

const TIMEOUT_MS = 30_000

export const canPrintPdf = (): boolean => Platform.isDesktopApp

/** Lays a page out on A4 out of sight and returns the PDF. Rejects when the app won't have it. */
export async function htmlToPdf(html: string): Promise<ArrayBuffer> {
  const page = activeDocument.body.createEl('webview' as 'div', { cls: 'pm-print-page' }) as unknown as PrintingPage
  let timer = 0
  try {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS)
      page.addEventListener('did-fail-load', () => reject(new Error('the page did not load')))
      page.addEventListener(
        'did-finish-load',
        () => {
          page.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true }).then(resolve, reject)
        },
        { once: true }
      )
      page.src = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
    })
    return new Uint8Array(bytes).buffer
  } finally {
    window.clearTimeout(timer)
    page.remove()
  }
}
