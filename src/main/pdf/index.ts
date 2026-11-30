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

/** A page with fewer letters than this has no usable text layer (blank, a picture, or a scan). */
export const MIN_CHARS_PER_PAGE = 20

export class ScannedPdfError extends Error {
  constructor(pages: number) {
    super(
      `This PDF has no text layer (${pages} pages of images, likely a scan). To read it, choose an OCR model (Settings → Default Models), or add it to a knowledge base that has a Vision Model set.`
    )
    this.name = 'ScannedPdfError'
  }
}

export interface PdfParseResult extends PdfMarkdown {
  /** letters in each page's text layer, index 0 = page 1 */
  pageChars: number[]
}

/** Almost no text in the whole document: a scan, unless its pages get recognized */
export function isMostlyScanned(result: Pick<PdfParseResult, 'textChars' | 'pages'>): boolean {
  return result.textChars < MIN_CHARS_PER_PAGE * result.pages * 0.5 && result.textChars < 200
}

/** 1-based numbers of pages without a usable text layer */
export function pagesWithoutText(result: Pick<PdfParseResult, 'pageChars'>): number[] {
  return result.pageChars.flatMap((chars, i) => (chars < MIN_CHARS_PER_PAGE ? [i + 1] : []))
}

/**
 * Text PDF → structured markdown with [page N] markers. Pages without a text layer simply
 * contribute nothing; pdf/ocr.ts decides whether to recognize them.
 */
export async function parsePdfToMarkdown(input: string | Uint8Array): Promise<PdfParseResult> {
  const pdfjs = await loadPdfJs()
  const data = typeof input === 'string' ? new Uint8Array(await readFile(input)) : input
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  })
  const doc = await loadingTask.promise
  try {
    const pages: PageText[] = []
    const pageChars: number[] = []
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
      pageChars.push(runs.reduce((sum, r) => sum + r.str.replace(/\s+/g, '').length, 0))
      page.cleanup()
    }
    const outline = await readOutline(doc)
    return { ...pagesToMarkdown(pages, outline), pageChars }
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
