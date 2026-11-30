import { beforeEach, describe, expect, it, vi } from 'vitest'

type PdfOcr = { getModel: () => Promise<unknown> } | undefined
const parseFile = vi.fn<(path: string, options?: { pdfOcr?: PdfOcr }) => Promise<string>>()
const getVisionProvider = vi.fn()

vi.mock('../../file-parser', () => ({ parseFile: (...a: [string, { pdfOcr?: PdfOcr }?]) => parseFile(...a) }))
vi.mock('../model-providers', () => ({ getVisionProvider: (...a: unknown[]) => getVisionProvider(...a) }))

const { LocalParser } = await import('./local-parser')
const meta = { mimeType: 'application/pdf', filename: 'scan.pdf' } as never

describe('LocalParser PDFs', () => {
  beforeEach(() => {
    parseFile.mockReset().mockResolvedValue('[page 1]\n\ntext')
    getVisionProvider.mockReset()
  })

  it("hands the knowledge base's vision model to the PDF parser, looked up only on demand", async () => {
    const model = { chat: vi.fn() }
    getVisionProvider.mockResolvedValue({ model })
    expect(await new LocalParser(7).parse('/x/scan.pdf', meta)).toBe('[page 1]\n\ntext')
    expect(getVisionProvider).not.toHaveBeenCalled()
    const ocr = parseFile.mock.calls[0][1]?.pdfOcr
    expect(await ocr?.getModel()).toBe(model)
    expect(getVisionProvider).toHaveBeenCalledWith(7)
  })

  it('without a vision model the parser gets null and decides (a scan becomes an error there)', async () => {
    getVisionProvider.mockResolvedValue(null)
    await new LocalParser(7).parse('/x/scan.pdf', meta)
    expect(await parseFile.mock.calls[0][1]?.pdfOcr?.getModel()).toBeNull()
  })

  it('the scanned-PDF error reaches the caller', async () => {
    parseFile.mockRejectedValue(Object.assign(new Error('no text layer'), { name: 'ScannedPdfError' }))
    await expect(new LocalParser(7).parse('/x/scan.pdf', meta)).rejects.toThrow('no text layer')
  })
})
