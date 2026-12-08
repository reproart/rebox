import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const parsed = vi.hoisted(() => ({
  current: { markdown: '', pages: 0, textChars: 0, headings: 0, pageChars: [] as number[] },
}))
const ink = vi.hoisted(() => ({ byPage: {} as Record<number, number>, rendered: [] as number[] }))

vi.mock('./index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./index')>()),
  parsePdfToMarkdown: async () => parsed.current,
}))
vi.mock('./render', () => ({
  renderPdfPages: async (
    _file: string,
    onPage: (n: number, url: string, total: number, ink: number) => Promise<void>,
    options: { pages?: number[] }
  ) => {
    for (const n of options.pages ?? []) {
      ink.rendered.push(n)
      await onPage(n, `data:image/jpeg;base64,PAGE${n}`, parsed.current.pages, ink.byPage[n] ?? 0.05)
    }
    return parsed.current.pages
  },
}))

const { mergeRecognizedPages, pageList, pdfToText, recognizePage } = await import('./ocr')
const { setOcrCacheDir } = await import('./ocr-cache')
type OcrModel = import('./ocr').OcrModel

/** A model that "reads" the page number out of the fake image */
function fakeModel(fail: number[] = []) {
  const chat = vi.fn(async (messages: { content: { type: string; image?: string }[] }[]) => {
    const page = Number(/PAGE(\d+)/.exec(messages[0].content[1].image ?? '')?.[1])
    if (fail.includes(page)) throw Object.assign(new Error('API Error'), { statusCode: 400, responseBody: 'too large' })
    return { contentParts: [{ type: 'text', text: `\`\`\`markdown\nScanned text of page ${page}\n\`\`\`` }] }
  })
  return { chat } as unknown as OcrModel & { chat: typeof chat }
}

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'rebox-ocr-'))
  file = path.join(dir, 'doc.pdf')
  await writeFile(file, `pdf ${Math.random()}`) // unique content: the OCR cache keys on size and mtime
  ink.byPage = {}
  ink.rendered = []
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** 4 pages: 1, 2 and 4 have text, 3 is a scan */
function mixedPdf() {
  parsed.current = {
    markdown: '[page 1]\n\nIntro\n\n[page 2]\n\nMethods\n\n[page 4]\n\nResults',
    pages: 4,
    textChars: 600,
    headings: 0,
    pageChars: [200, 200, 0, 200],
  }
}

describe('mergeRecognizedPages', () => {
  it('puts each recognized page in order, after its marker', () => {
    const md = 'Preface\n\n[page 1]\n\nA\n\n[page 3]\n\nC'
    expect(mergeRecognizedPages(md, new Map([[2, 'B']]))).toBe(
      'Preface\n\n[page 1]\n\nA\n\n[page 2]\n\nB\n\n[page 3]\n\nC'
    )
    expect(
      mergeRecognizedPages(
        '',
        new Map([
          [2, 'B'],
          [1, 'A'],
        ])
      )
    ).toBe('[page 1]\n\nA\n\n[page 2]\n\nB')
  })

  it('lists pages as ranges', () => {
    expect(pageList([3])).toBe('page 3')
    expect(pageList([3, 4, 7, 9, 10, 11, 12])).toBe('pages 3, 4, 7, 9–12')
  })
})

describe('recognizePage', () => {
  it('tries once more after a network-level failure, not after a 4xx', async () => {
    const flaky = {
      chat: vi
        .fn()
        .mockRejectedValueOnce(new Error('fetch failed'))
        .mockResolvedValueOnce({ contentParts: [{ type: 'text', text: 'ok' }] }),
    }
    expect(await recognizePage(flaky as never, 1, 1, 'data:')).toBe('ok')
    const rejected = { chat: vi.fn().mockRejectedValue(Object.assign(new Error('bad'), { statusCode: 413 })) }
    await expect(recognizePage(rejected as never, 2, 2, 'data:')).rejects.toThrow(
      'Vision model failed on page 2: bad (HTTP 413)'
    )
    expect(rejected.chat).toHaveBeenCalledTimes(1)
  })

  it('strips code fences and thinking', async () => {
    const model = {
      chat: vi.fn(async () => ({ contentParts: [{ type: 'text', text: '<think>hmm</think>```md\n# Title\n```' }] })),
    }
    expect(await recognizePage(model as never, 1, 1, 'data:')).toBe('# Title')
  })
})

describe('pdfToText', () => {
  it('a text PDF never asks for a model', async () => {
    parsed.current = { markdown: '[page 1]\n\nText', pages: 1, textChars: 300, headings: 0, pageChars: [300] }
    const getModel = vi.fn()
    expect(await pdfToText(file, { getModel })).toBe('[page 1]\n\nText')
    expect(getModel).not.toHaveBeenCalled()
  })

  it('recognizes only the page without text and puts it in place', async () => {
    mixedPdf()
    const model = fakeModel()
    const progress: string[] = []
    const text = await pdfToText(file, {
      getModel: async () => model,
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    })
    expect(text).toBe(
      '[page 1]\n\nIntro\n\n[page 2]\n\nMethods\n\n[page 3]\n\nScanned text of page 3\n\n[page 4]\n\nResults'
    )
    expect(ink.rendered).toEqual([3])
    expect(model.chat).toHaveBeenCalledTimes(1)
    expect(progress).toEqual(['0/1', '1/1'])
  })

  it('skips blank pages without a model call', async () => {
    parsed.current = { markdown: '', pages: 3, textChars: 0, headings: 0, pageChars: [0, 0, 0] }
    ink.byPage = { 2: 0 }
    const model = fakeModel()
    const text = await pdfToText(file, { getModel: async () => model })
    expect(model.chat).toHaveBeenCalledTimes(2)
    expect(text).toBe('[page 1]\n\nScanned text of page 1\n\n[page 3]\n\nScanned text of page 3')
  })

  it('without a model: a scan is an error, a partly scanned PDF keeps its text with a note', async () => {
    parsed.current = { markdown: '', pages: 2, textChars: 0, headings: 0, pageChars: [0, 0] }
    await expect(pdfToText(file, { getModel: async () => null })).rejects.toMatchObject({ name: 'ScannedPdfError' })
    await expect(pdfToText(file)).rejects.toMatchObject({ name: 'ScannedPdfError' })

    mixedPdf()
    expect(await pdfToText(file, { getModel: async () => null })).toBe(
      '[page 1]\n\nIntro\n\n[page 2]\n\nMethods\n\n[page 4]\n\nResults\n\n[No text layer on page 3 (images or blank pages); their content is not included.]'
    )
  })

  it('recognizes at most maxPages pages and says which were left out', async () => {
    parsed.current = { markdown: '', pages: 5, textChars: 0, headings: 0, pageChars: [0, 0, 0, 0, 0] }
    const model = fakeModel()
    const text = await pdfToText(file, { getModel: async () => model, maxPages: 2 })
    expect(model.chat).toHaveBeenCalledTimes(2)
    expect(text).toMatch(/\[page 2\]\n\nScanned text of page 2\n\n\[Not recognized: pages 3–5 \(no text layer\)\./)
  })

  it('a failed page gets a note; when every page fails, the error names the page', async () => {
    parsed.current = { markdown: '', pages: 3, textChars: 0, headings: 0, pageChars: [0, 0, 0] }
    const text = await pdfToText(file, { getModel: async () => fakeModel([2]) })
    expect(text).toMatch(
      /\[page 3\]\n\nScanned text of page 3\n\n\[Could not recognize page 2: the vision model failed\.\]$/
    )

    await writeFile(file, 'other content') // new cache key
    await expect(pdfToText(file, { getModel: async () => fakeModel([1, 2, 3]) })).rejects.toThrow(
      'Vision model failed on page 1: API Error (HTTP 400 — too large)'
    )
  })

  it('reuses the recognized text for the same unchanged file', async () => {
    mixedPdf()
    const model = fakeModel()
    const first = await pdfToText(file, { getModel: async () => model })
    expect(await pdfToText(file, { getModel: async () => model })).toBe(first)
    expect(model.chat).toHaveBeenCalledTimes(1)
  })
})

describe('pdfToText with the disk cache and a stop', () => {
  let cacheDir: string
  beforeEach(async () => {
    cacheDir = await mkdtemp(path.join(os.tmpdir(), 'rebox-ocr-cache-'))
    setOcrCacheDir(cacheDir)
  })
  afterEach(async () => {
    setOcrCacheDir(null)
    await rm(cacheDir, { recursive: true, force: true })
  })
  const named = <T extends OcrModel>(model: T, modelId = 'vision-1') => Object.assign(model, { name: 'prov', modelId })

  it('a page recognized before is not asked again, even after the memory cache is gone', async () => {
    parsed.current = { markdown: '', pages: 3, textChars: 0, headings: 0, pageChars: [0, 0, 0] }
    const first = named(fakeModel())
    const a = await pdfToText(file, { getModel: async () => first })
    expect(first.chat).toHaveBeenCalledTimes(3)

    // the same content under another name and mtime: the memory cache misses, the disk does not
    const copy = path.join(dir, 'copy.pdf')
    await copyFile(file, copy)
    const second = named(fakeModel())
    const b = await pdfToText(copy, { getModel: async () => second })
    expect(second.chat).not.toHaveBeenCalled()
    expect(b).toBe(a)
  })

  it('a run that failed on a page continues from where it stopped', async () => {
    parsed.current = { markdown: '', pages: 3, textChars: 0, headings: 0, pageChars: [0, 0, 0] }
    const flaky = named(fakeModel([2]))
    const text = await pdfToText(file, { getModel: async () => flaky })
    expect(text).toMatch(/Could not recognize page 2/)

    const fixed = named(fakeModel())
    const again = await pdfToText(file, { getModel: async () => fixed })
    expect(fixed.chat).toHaveBeenCalledTimes(1) // only page 2
    expect(again).toMatch(/\[page 2\]\n\nScanned text of page 2/)
    expect(again).not.toMatch(/Could not recognize/)
  })

  it('another model starts afresh', async () => {
    parsed.current = { markdown: '', pages: 2, textChars: 0, headings: 0, pageChars: [0, 0] }
    await pdfToText(file, { getModel: async () => named(fakeModel(), 'vision-1') })
    const other = named(fakeModel(), 'vision-2')
    await pdfToText(file, { getModel: async () => other })
    expect(other.chat).toHaveBeenCalledTimes(2)
  })

  it('without a model id nothing is kept on disk', async () => {
    parsed.current = { markdown: '', pages: 2, textChars: 0, headings: 0, pageChars: [0, 0] }
    const anon = fakeModel()
    await pdfToText(file, { getModel: async () => anon })
    await writeFile(file, 'same pdf, new mtime')
    const anon2 = fakeModel()
    await pdfToText(file, { getModel: async () => anon2 })
    expect(anon2.chat).toHaveBeenCalledTimes(2)
  })

  it('a stop ends the run with an error and keeps what was recognized', async () => {
    parsed.current = { markdown: '', pages: 4, textChars: 0, headings: 0, pageChars: [0, 0, 0, 0] }
    const controller = new AbortController()
    const model = named(fakeModel())
    const chat = model.chat
    model.chat = (async (...args: Parameters<typeof chat>) => {
      const res = await chat(...args)
      if (chat.mock.calls.length >= 2) controller.abort()
      return res
    }) as typeof chat
    await expect(pdfToText(file, { getModel: async () => model, signal: controller.signal })).rejects.toThrow()
    expect(chat.mock.calls.length).toBeLessThan(4)

    const resumed = named(fakeModel())
    const text = await pdfToText(file, { getModel: async () => resumed })
    expect(resumed.chat.mock.calls.length).toBeLessThan(4) // what was done before the stop is not repeated
    expect(text).toMatch(/\[page 4\]/)
  })
})
