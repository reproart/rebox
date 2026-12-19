import { describe, expect, it } from 'vitest'
import {
  hasMedia,
  mediaModelOutput,
  mediaNote,
  mediaParts,
  resultText,
  resultWithNotes,
  stashMedia,
} from './tool-media'

const b64 = (bytes: number) => Buffer.alloc(bytes, 1).toString('base64')
const withImage = (extra: object = {}) => ({
  content: [
    { type: 'text', text: 'Plan overview: 3 rooms' },
    { type: 'image', data: b64(100_000), mimeType: 'image/png' },
    ...[extra].filter((x) => Object.keys(x).length),
  ],
})

describe('media parts of an MCP result', () => {
  it('are found with their place, kind, type and size', () => {
    const r = {
      content: [
        { type: 'text', text: 'a' },
        { type: 'image', data: b64(3000), mimeType: 'image/jpeg' },
        { type: 'audio', data: b64(600), mimeType: 'audio/wav' },
        { type: 'resource', resource: { uri: 'file:///a.pdf', mimeType: 'application/pdf', blob: b64(900) } },
        { type: 'resource', resource: { uri: 'file:///a.txt', mimeType: 'text/plain', text: 'plain' } },
      ],
    }
    expect(mediaParts(r).map((m) => [m.index, m.kind, m.mimeType, m.bytes])).toEqual([
      [1, 'image', 'image/jpeg', 3000],
      [2, 'audio', 'audio/wav', 600],
      [3, 'blob', 'application/pdf', 900],
    ])
    expect(hasMedia(r)).toBe(true)
    expect(hasMedia({ content: [{ type: 'text', text: 'x' }] })).toBe(false)
    expect(hasMedia('a string')).toBe(false)
    expect(hasMedia(null)).toBe(false)
    expect(hasMedia({ content: 'not a list' })).toBe(false)
  })
})

describe('what a model that takes no media reads', () => {
  it('is the text and a short note instead of the picture, nothing like its base64', () => {
    const text = resultText(withImage())
    expect(text).toBe(`Plan overview: 3 rooms\n${mediaNote({ kind: 'image', mimeType: 'image/png', bytes: 100_000 })}`)
    expect(text).toContain('image/png, 98 KB')
    expect(text.length).toBeLessThan(250)
    const noted = resultWithNotes(withImage())
    expect(JSON.stringify(noted)).not.toContain(b64(1000))
    expect(hasMedia(noted)).toBe(false)
  })

  it('leaves a result without media as it was', () => {
    const r = { content: [{ type: 'text', text: 'x' }], isError: false }
    expect(resultWithNotes(r)).toBe(r)
  })
})

describe('stashMedia', () => {
  it('moves the base64 to the storage and keeps a key, a type and a size', async () => {
    const saved: [string, number][] = []
    const stashed = await stashMedia(withImage(), async (mime, data) => {
      saved.push([mime, data.length])
      return `blob-${saved.length}`
    })
    expect(saved).toHaveLength(1)
    expect(JSON.stringify(stashed).length).toBeLessThan(400)
    expect(mediaParts(stashed)).toEqual([
      { index: 1, kind: 'image', mimeType: 'image/png', storageKey: 'blob-1', bytes: 100_000 },
    ])
    // a second time there is nothing to move
    expect(await stashMedia(stashed, async () => 'again')).toBe(stashed)
  })

  it('turns a part whose save failed into its note, so the base64 is not kept either way', async () => {
    const stashed = await stashMedia(withImage(), async () => {
      throw new Error('disk full')
    })
    expect(hasMedia(stashed)).toBe(false)
    expect(resultText(stashed)).toContain('image/png')
    expect(JSON.stringify(stashed)).not.toContain(b64(1000))
  })
})

describe('mediaModelOutput', () => {
  it('as notes: one text, an error stays an error', async () => {
    expect(await mediaModelOutput(withImage(), 'note')).toEqual({
      type: 'text',
      value: resultText(withImage()),
    })
    expect(await mediaModelOutput({ ...withImage(), isError: true }, 'note')).toMatchObject({ type: 'error-text' })
  })

  it('as media: the picture goes as a picture, from the result itself or from the storage; sounds stay notes', async () => {
    const r = withImage()
    const inline = await mediaModelOutput(r, 'media')
    expect(inline).toMatchObject({ type: 'content' })
    const parts = (inline as { value: { type: string }[] }).value
    expect(parts.map((p) => p.type)).toEqual(['text', 'image-data'])
    const stored = await stashMedia(
      { content: [...r.content, { type: 'audio', data: b64(500), mimeType: 'audio/wav' }] },
      async (_m, d) => `k:${d.length}`
    )
    const fromStore = (await mediaModelOutput(stored, 'media', async (key) => `data-of-${key}`)) as {
      value: { type: string; data?: string; text?: string }[]
    }
    expect(fromStore.value.map((p) => p.type)).toEqual(['text', 'image-data', 'text'])
    expect(fromStore.value[1].data).toMatch(/^data-of-k:/)
    expect(fromStore.value[2].text).toContain('audio/wav')
    // a picture that cannot be read any more becomes its note
    const lost = (await mediaModelOutput(stored, 'media', async () => null)) as { value: { type: string }[] }
    expect(lost.value.map((p) => p.type)).toEqual(['text', 'text', 'text'])
  })
})
