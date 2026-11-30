import { readFile } from 'node:fs/promises'
import { BrowserWindow } from 'electron'
// The legacy browser build of pdf.js (the modern one needs newer JS than Electron 35's Chromium 134), bundled as text and loaded into a hidden window as blob modules:
// Chromium has a canvas, the main process does not, and nothing has to be shipped as files.
import pdfjsSource from 'pdfjs-dist/legacy/build/pdf.min.mjs?raw'
import pdfjsWorkerSource from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw'

/** Target width of a rendered page: enough for a vision model to read body text. */
const TARGET_WIDTH_PX = 1600
const JPEG_QUALITY = 0.85

const PAGE_SCRIPT = `
(async () => {
  const blobUrl = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const pdfjs = await import(blobUrl(window.__pdfjsSource))
  pdfjs.GlobalWorkerOptions.workerSrc = blobUrl(window.__pdfjsWorkerSource)
  window.__openPdf = async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    window.__pdf = await pdfjs.getDocument({ data: bytes }).promise
    return window.__pdf.numPages
  }
  window.__renderPage = async (n, targetWidth, quality) => {
    const page = await window.__pdf.getPage(n)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(4, targetWidth / base.width) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport }).promise
    page.cleanup()
    // share of dark pixels (sampled on a grid, no smoothing): ~0 for a blank page, a few % for text
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let dark = 0
    let sampled = 0
    for (let y = 0; y < canvas.height; y += 3) {
      for (let x = 0; x < canvas.width; x += 3) {
        const i = (y * canvas.width + x) * 4
        sampled++
        if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 128) dark++
      }
    }
    const url = canvas.toDataURL('image/jpeg', quality)
    canvas.width = canvas.height = 0
    return { url, ink: sampled ? dark / sampled : 0 }
  }
  return true
})()
`

/**
 * Renders PDF pages to JPEG data URLs in a hidden, sandboxed window, one page at a time
 * (each page is handed to onPage before the next is drawn, so memory stays flat).
 * `ink` is the share of dark pixels, to tell blank pages from pages with content.
 */
export async function renderPdfPages(
  input: string | Uint8Array,
  onPage: (pageNumber: number, dataUrl: string, totalPages: number, ink: number) => Promise<void>,
  options: { pages?: number[]; signal?: AbortSignal } = {}
): Promise<number> {
  const data = typeof input === 'string' ? await readFile(input) : Buffer.from(input)
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // own in-memory session: the network block below must not touch the app's default session
      partition: 'pdf-render',
    },
  })
  // the window loads nothing from the network
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) =>
    cb({ cancel: true })
  )
  try {
    await win.loadURL('about:blank')
    await win.webContents.executeJavaScript(
      `window.__pdfjsSource = ${JSON.stringify(pdfjsSource)}; window.__pdfjsWorkerSource = ${JSON.stringify(pdfjsWorkerSource)}; true`
    )
    await win.webContents.executeJavaScript(PAGE_SCRIPT)
    const total: number = await win.webContents.executeJavaScript(
      `window.__openPdf(${JSON.stringify(data.toString('base64'))})`
    )
    const pages = options.pages?.filter((n) => n >= 1 && n <= total) ?? Array.from({ length: total }, (_, i) => i + 1)
    for (const n of pages) {
      if (options.signal?.aborted) throw new Error('PDF rendering canceled')
      const page: { url: string; ink: number } = await win.webContents.executeJavaScript(
        `window.__renderPage(${n}, ${TARGET_WIDTH_PX}, ${JPEG_QUALITY})`
      )
      await onPage(n, page.url, total, page.ink)
    }
    return total
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
