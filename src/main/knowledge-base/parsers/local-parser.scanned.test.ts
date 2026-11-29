import { beforeEach, describe, expect, it, vi } from 'vitest'

class ScannedPdfError extends Error {
  name = 'ScannedPdfError'
}
const parseFile = vi.fn()
const getVisionProvider = vi.fn()
const chat = vi.fn()

vi.mock('../../file-parser', () => ({ parseFile: (...a: unknown[]) => parseFile(...a) }))
vi.mock('../model-providers', () => ({ getVisionProvider: (...a: unknown[]) => getVisionProvider(...a) }))
vi.mock('../../pdf/render', () => ({
  renderPdfPages: async (_path: string, onPage: (n: number, url: string, total: number) => Promise<void>) => {
    await onPage(1, 'data:image/jpeg;base64,AAA', 2)
    await onPage(2, 'data:image/jpeg;base64,BBB', 2)
    return 2
  },
}))

const { LocalParser } = await import('./local-parser')
const meta = { mimeType: 'application/pdf', filename: 'scan.pdf' } as never

describe('LocalParser scanned PDFs', () => {
  beforeEach(() => {
    parseFile.mockReset().mockRejectedValue(new ScannedPdfError('no text layer'))
    getVisionProvider.mockReset()
    chat.mockReset()
  })

  it('recognizes each page with the vision model and keeps page markers', async () => {
    getVisionProvider.mockResolvedValue({ model: { chat } })
    chat
      .mockResolvedValueOnce({ contentParts: [{ type: 'text', text: '```markdown\n# Договор\nТекст.\n```' }] })
      .mockResolvedValueOnce({ contentParts: [{ type: 'text', text: '## 3. Warranty\n24 months.' }] })
    const md = await new LocalParser(1).parse('/x/scan.pdf', meta)
    expect(md).toBe('[page 1]\n\n# Договор\nТекст.\n\n[page 2]\n\n## 3. Warranty\n24 months.')
    expect(chat).toHaveBeenCalledTimes(2)
    const firstMessage = chat.mock.calls[0][0][0]
    expect(firstMessage.content[1]).toMatchObject({ type: 'image', mediaType: 'image/jpeg' })
  })

  it('without a vision model the scanned-PDF error reaches the user', async () => {
    getVisionProvider.mockResolvedValue(null)
    await expect(new LocalParser(1).parse('/x/scan.pdf', meta)).rejects.toThrow('no text layer')
  })

  it('reports which page failed, with the HTTP status', async () => {
    getVisionProvider.mockResolvedValue({ model: { chat } })
    chat.mockRejectedValue(Object.assign(new Error('API Error'), { statusCode: 400, responseBody: 'image too large' }))
    await expect(new LocalParser(1).parse('/x/scan.pdf', meta)).rejects.toThrow(
      'Vision model failed on page 1: API Error (HTTP 400 — image too large)'
    )
  })
})
