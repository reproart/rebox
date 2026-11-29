import { readFile } from 'node:fs/promises'
// pdf.js runs its "worker" on the main thread when globalThis.pdfjsWorker is set — no worker
// file to resolve at runtime, which keeps it working inside the bundled main process.
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import { type OutlineEntry, type PageText, type PdfMarkdown, pagesToMarkdown } from './layout'

;(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfjsWorker

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjsPromise: Promise<PdfJs> | null = null
const loadPdfJs = () => {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

/** Below this many letters per page a PDF is treated as scanned (no usable text layer). */
const MIN_CHARS_PER_PAGE = 20

export class ScannedPdfError extends Error {
  constructor(pages: number) {
    super(
      `This PDF has no text layer (${pages} pages of images, likely a scan). To read it, add it to a knowledge base that has a Vision Model set: Rebox then recognizes the pages with that model.`
    )
    this.name = 'ScannedPdfError'
  }
}

export async function parsePdfToMarkdown(input: string | Uint8Array): Promise<PdfMarkdown> {
  const pdfjs = await loadPdfJs()
  const data = typeof input === 'string' ? new Uint8Array(await readFile(input)) : input
  const loadingTask = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  })
  const doc = await loadingTask.promise
  try {
    const pages: PageText[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const [, , width, height] = page.view
      const content = await page.getTextContent()
      const runs = []
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue
        const [a, b, c, d, e, f] = item.transform as number[]
        // skip rotated text (watermarks, the vertical arXiv stamp, axis labels)
        if (Math.abs(b) > 0.1 * Math.hypot(a, b)) continue
        runs.push({
          str: item.str,
          x: e,
          y: f,
          width: item.width,
          fontSize: Math.hypot(c, d) || Math.abs(d) || item.height,
        })
      }
      pages.push({ width, height, runs })
      page.cleanup()
    }
    const outline = await readOutline(doc)
    const result = pagesToMarkdown(pages, outline)
    if (result.textChars < MIN_CHARS_PER_PAGE * doc.numPages * 0.5 && result.textChars < 200) {
      throw new ScannedPdfError(doc.numPages)
    }
    return result
  } finally {
    await loadingTask.destroy()
  }
}

type PdfDoc = Awaited<ReturnType<PdfJs['getDocument']>['promise']>

async function readOutline(doc: PdfDoc): Promise<OutlineEntry[]> {
  try {
    const outline = await doc.getOutline()
    if (!outline) return []
    const flat: OutlineEntry[] = []
    const walk = async (items: typeof outline, depth: number) => {
      for (const item of items) {
        let page: number | undefined
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest
          if (Array.isArray(dest) && dest[0]) page = (await doc.getPageIndex(dest[0])) + 1
        } catch {
          // unresolvable destination: match by title only
        }
        flat.push({ title: item.title, depth, page })
        if (item.items?.length) await walk(item.items, depth + 1)
      }
    }
    await walk(outline, 0)
    return flat
  } catch {
    return []
  }
}
