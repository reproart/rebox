import { stat } from 'node:fs/promises'
import type { ModelMessage } from 'ai'
import type { ModelInterface } from '../../shared/models/types'
import { isMostlyScanned, pagesWithoutText, parsePdfToMarkdown, ScannedPdfError } from './index'

/**
 * PDF → text, recognizing the pages that have no text layer (scans, photographed pages) with a
 * vision model: a fully scanned PDF and a text PDF with a few scanned pages alike. The recognized
 * text goes where the page was, with the same [page N] markers as text pages.
 *
 * Used by chat attachments (the OCR model from Default Models), knowledge bases (their Vision
 * Model) and the Files MCP server.
 */

export type OcrModel = Pick<ModelInterface, 'chat'>

export interface PdfOcrOptions {
  /** Called only when the PDF has pages without text; null = no model configured */
  getModel: () => Promise<OcrModel | null>
  /** Recognize at most this many pages (chat attachments stay quick); the rest get a note */
  maxPages?: number
  onProgress?: (done: number, total: number) => void
}

/** A page whose rendering is less dark than this is blank (or nearly): not worth a model call */
export const MIN_INK = 0.003
const CONCURRENCY = 3
const RETRY_DELAY_MS = 1000

export async function recognizePage(model: OcrModel, pageNumber: number, total: number, dataUrl: string) {
  return askVisionModel(
    model,
    `This is page ${pageNumber} of ${total} of a document, as an image. Transcribe all of its text into Markdown, in reading order: headings as #/##/###, lists as lists, tables as Markdown tables. Keep the original language. Output only the transcription — no comments, no code fences. If the page has no text, output nothing.`,
    dataUrl,
    'image/jpeg',
    `page ${pageNumber}`
  )
}

/** An image file (a chart, a diagram, a screenshot, a scan) as text: its text transcribed, the rest described */
export async function describeImage(model: OcrModel, fileName: string, dataUrl: string, mediaType: string) {
  return askVisionModel(
    model,
    `This is the image file "${fileName}". 1) Transcribe all of its text into Markdown in reading order, tables as Markdown tables, keeping the original language. 2) Then, under a line "Image:", describe what it shows in a few sentences: for a chart the axes, series and the values you can read; for a diagram the boxes and arrows; for a screenshot or a photo what is on it. Output only that, no code fences.`,
    dataUrl,
    mediaType,
    fileName
  )
}

async function askVisionModel(model: OcrModel, prompt: string, dataUrl: string, mediaType: string, what: string) {
  const msg: ModelMessage = {
    role: 'user',
    content: [
      { type: 'text', text: prompt },
      { type: 'image', image: dataUrl, mediaType },
    ],
  }
  let result: Awaited<ReturnType<OcrModel['chat']>> | undefined
  for (let attempt = 1; !result; attempt++) {
    try {
      result = await model.chat([msg], {})
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      // one more try for a dropped connection or a busy server; a 4xx would only fail again
      if (attempt === 1 && !(status && status >= 400 && status < 500)) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
        continue
      }
      throw describeFailure(error, what)
    }
  }
  return result.contentParts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^```(?:markdown|md)?\s*\n?|\n?```\s*$/g, '')
    .trim()
}

function describeFailure(error: unknown, what: string): Error {
  const e = error as { responseBody?: string; statusCode?: number; cause?: unknown }
  const details = [
    e.statusCode && `HTTP ${e.statusCode}`,
    e.responseBody && String(e.responseBody).slice(0, 300),
    e.cause && String(e.cause),
  ]
    .filter(Boolean)
    .join(' — ')
  return new Error(`Vision model failed on ${what}: ${(error as Error).message}${details ? ` (${details})` : ''}`)
}

/** Puts recognized pages into the markdown in page order, each after its own [page N] marker */
export function mergeRecognizedPages(markdown: string, recognized: Map<number, string>): string {
  if (recognized.size === 0) return markdown
  const segments: { page: number; text: string }[] = []
  let current: { page: number; parts: string[] } = { page: 0, parts: [] }
  const flush = () => {
    if (current.parts.length) segments.push({ page: current.page, text: current.parts.join('\n\n') })
  }
  for (const block of markdown ? markdown.split('\n\n') : []) {
    const marker = /^\[page (\d+)\]$/.exec(block)
    if (marker) {
      flush()
      current = { page: Number(marker[1]), parts: [block] }
    } else {
      current.parts.push(block)
    }
  }
  flush()
  for (const [page, text] of recognized) segments.push({ page, text: `[page ${page}]\n\n${text}` })
  // stable sort keeps text before the first marker (page 0) first
  return segments
    .sort((a, b) => a.page - b.page)
    .map((s) => s.text)
    .join('\n\n')
}

/** "page 3", "pages 3, 7", "pages 51–300" (runs of consecutive pages as ranges) */
export function pageList(pages: number[]): string {
  const runs: string[] = []
  for (let i = 0; i < pages.length; i++) {
    let j = i
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++
    runs.push(j - i >= 2 ? `${pages[i]}–${pages[j]}` : pages.slice(i, j + 1).join(', '))
    i = j
  }
  return `${pages.length === 1 ? 'page' : 'pages'} ${runs.join(', ')}`
}

const cache = new Map<string, string>()
const CACHE_SIZE = 10

/** Text of a PDF, with pages without a text layer recognized when a model is available. */
export async function pdfToText(filePath: string, ocr?: PdfOcrOptions): Promise<string> {
  const result = await parsePdfToMarkdown(filePath)
  const missing = pagesWithoutText(result)
  if (missing.length === 0) return result.markdown

  const model = ocr ? await ocr.getModel() : null
  if (!model) {
    if (isMostlyScanned(result)) throw new ScannedPdfError(result.pages)
    return `${result.markdown}\n\n[No text layer on ${pageList(missing)} (images or blank pages); their content is not included.]`
  }

  const info = await stat(filePath)
  const cacheKey = `${filePath}:${info.size}:${info.mtimeMs}:${ocr?.maxPages ?? ''}`
  const cached = cache.get(cacheKey)
  if (cached !== undefined) return cached

  const toRecognize = missing.slice(0, ocr?.maxPages ?? missing.length)
  const skipped = missing.slice(toRecognize.length)
  const recognized = new Map<number, string>()
  const failed: number[] = []
  let firstError: unknown = null
  let done = 0
  ocr?.onProgress?.(0, toRecognize.length)
  const finishPage = () => ocr?.onProgress?.(++done, toRecognize.length)

  const inflight = new Set<Promise<void>>()
  const { renderPdfPages } = await import('./render')
  await renderPdfPages(
    filePath,
    async (pageNumber, dataUrl, total, ink) => {
      if (ink < MIN_INK) {
        finishPage()
        return
      }
      while (inflight.size >= CONCURRENCY) await Promise.race(inflight)
      const task: Promise<void> = recognizePage(model, pageNumber, total, dataUrl)
        .then((text) => {
          if (text) recognized.set(pageNumber, text)
        })
        .catch((error) => {
          firstError ??= error
          failed.push(pageNumber)
        })
        .finally(() => {
          inflight.delete(task)
          finishPage()
        })
      inflight.add(task)
    },
    { pages: toRecognize }
  )
  await Promise.all(inflight)

  if (failed.length && recognized.size === 0) throw firstError
  if (isMostlyScanned(result) && recognized.size === 0) {
    throw new Error('The vision model returned no text for this scanned PDF')
  }
  let text = mergeRecognizedPages(result.markdown, recognized)
  if (failed.length) {
    text += `\n\n[Could not recognize ${pageList(failed.sort((a, b) => a - b))}: the vision model failed.]`
  }
  if (skipped.length) {
    text += `\n\n[Not recognized: ${pageList(skipped)} (no text layer). Only ${toRecognize.length} such pages are recognized per file; add the file to a knowledge base to read all of it.]`
  }

  cache.set(cacheKey, text)
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string)
  return text
}
