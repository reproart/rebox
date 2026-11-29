import fs from 'node:fs'
import type { ModelMessage } from 'ai'
import {
  isEpubFilePath,
  isLegacyOfficeFilePath,
  isOfficeFilePath,
  isTextFilePath,
} from '../../../shared/file-extensions'
import type { DocumentParserType } from '../../../shared/types/settings'
import { parseFile } from '../../file-parser'
import { getVisionProvider } from '../model-providers'
import type { DocumentParser, ParserFileMeta } from './types'

/**
 * Local document parser
 * Uses built-in libraries for document parsing
 * Supports: Office files, images (via vision model), EPUB, text files
 */
export class LocalParser implements DocumentParser {
  readonly type: DocumentParserType = 'local'

  constructor(private kbId?: number) {}

  async parse(filePath: string, meta: ParserFileMeta): Promise<string> {
    if (isLegacyOfficeFilePath(filePath)) {
      throw new Error(
        'Legacy Office formats (.doc/.xls/.ppt) are not supported by local parser. Please convert to .docx/.xlsx/.pptx or switch document parser to Chatbox AI.'
      )
    }

    if (isOfficeFilePath(filePath)) {
      try {
        return await parseFile(filePath)
      } catch (error) {
        // Scanned PDF (no text layer): recognize the pages with the knowledge base's vision model
        if ((error as Error)?.name === 'ScannedPdfError' && this.kbId && (await getVisionProvider(this.kbId))) {
          return await this.parseScannedPdf(filePath)
        }
        throw error
      }
    }

    if (meta.mimeType.startsWith('image/')) {
      return await this.parseImage(filePath, meta)
    }

    if (isEpubFilePath(filePath)) {
      return await parseFile(filePath)
    }

    if (isTextFilePath(filePath)) {
      return await parseFile(filePath)
    }

    throw new Error(`Unsupported file type: ${meta.mimeType}`)
  }

  /**
   * Scanned PDF → markdown: each page is rendered to an image (hidden Chromium window) and
   * transcribed by the vision model, one page at a time, with [page N] markers like text PDFs.
   */
  private async parseScannedPdf(filePath: string): Promise<string> {
    const vision = await getVisionProvider(this.kbId!)
    if (!vision) throw new Error('Vision model not configured for this knowledge base')
    const { renderPdfPages } = await import('../../pdf/render')
    const parts: string[] = []
    let recognized = 0
    await renderPdfPages(filePath, async (pageNumber, dataUrl, total) => {
      const msg: ModelMessage = {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `This is page ${pageNumber} of ${total} of a scanned document. Transcribe all of its text into Markdown, in reading order: headings as #/##/###, lists as lists, tables as Markdown tables. Keep the original language. Output only the transcription — no comments, no code fences. If the page has no text, output nothing.`,
          },
          { type: 'image', image: dataUrl, mediaType: 'image/jpeg' },
        ],
      }
      let result: Awaited<ReturnType<typeof vision.model.chat>>
      try {
        result = await vision.model.chat([msg], {})
      } catch (error) {
        const e = error as { responseBody?: string; statusCode?: number; cause?: unknown }
        const details = [
          e.statusCode && `HTTP ${e.statusCode}`,
          e.responseBody && String(e.responseBody).slice(0, 300),
          e.cause && String(e.cause),
        ]
          .filter(Boolean)
          .join(' — ')
        throw new Error(
          `Vision model failed on page ${pageNumber}: ${(error as Error).message}${details ? ` (${details})` : ''}`
        )
      }
      const text = result.contentParts
        .filter((p) => p.type === 'text')
        .map((p: { type: 'text'; text: string }) => p.text)
        .join('')
        .replace(/^```(?:markdown|md)?\s*\n?|\n?```\s*$/g, '')
        .trim()
      if (text) recognized++
      parts.push(`[page ${pageNumber}]`, text)
    })
    if (recognized === 0) throw new Error('The vision model returned no text for this scanned PDF')
    return parts.filter(Boolean).join('\n\n')
  }

  /**
   * Parse image file using vision model (OCR)
   */
  private async parseImage(filePath: string, meta: ParserFileMeta): Promise<string> {
    if (!this.kbId) {
      throw new Error('Knowledge base ID required for image parsing')
    }

    const vision = await getVisionProvider(this.kbId)
    if (!vision) {
      throw new Error('Vision model not configured for this knowledge base')
    }

    const { model: visionModel } = vision

    // Read image as base64
    const imageBase64 = fs.readFileSync(filePath, { encoding: 'base64' })
    const dataUrl = `data:${meta.mimeType};base64,${imageBase64}`

    // Assemble chat message with image
    const msg: ModelMessage = {
      role: 'user',
      content: [
        {
          type: 'text',
          text: 'OCR the following image into Markdown. Do not surround your output with triple backticks.',
        },
        { type: 'image', image: dataUrl, mediaType: meta.mimeType },
      ],
    }

    const chatResult = await visionModel.chat([msg], {})
    const text = chatResult.contentParts
      .filter((p) => p.type === 'text')
      .map((p: { type: 'text'; text: string }) => p.text)
      .join('')

    return text
  }
}
