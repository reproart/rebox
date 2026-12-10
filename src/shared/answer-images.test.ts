import { describe, expect, it } from 'vitest'
import {
  isImageType,
  knownImageUrls,
  parseImageRequest,
  parseZimImageUrl,
  proxiedImageUrl,
  zimImageUrl,
} from './answer-images'

describe('addresses of pictures in answers', () => {
  it('writes and reads the address of a library picture, with spaces and non-latin names', () => {
    for (const path of ['I/heart.png', 'I/heart diagram (1).png', 'I/сердце.jpg']) {
      const url = zimImageUrl('wikipedia_en', path)
      expect(url.startsWith('rebox-zim://wikipedia_en/')).toBe(true)
      expect(parseZimImageUrl(url)).toEqual({ book: 'wikipedia_en', path })
    }
    expect(parseZimImageUrl('https://example.com/a.png')).toBeNull()
  })

  it('goes to the app scheme and back for web and library pictures', () => {
    const web = proxiedImageUrl('https://example.com/a b.png?x=1&y=2') as string
    expect(web.startsWith('rebox-image://web/')).toBe(true)
    expect(parseImageRequest(web)).toEqual({ kind: 'web', url: 'https://example.com/a%20b.png?x=1&y=2' })
    const zim = proxiedImageUrl(zimImageUrl('b', 'I/a b.png')) as string
    expect(parseImageRequest(zim)).toEqual({ kind: 'zim', book: 'b', path: 'I/a b.png' })
    expect(parseImageRequest(proxiedImageUrl('https://пример.рф/ф.png') as string)).toMatchObject({ kind: 'web' })
  })

  it('does not proxy what is not a web or library picture', () => {
    for (const src of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '/relative.png',
      '',
    ]) {
      expect(proxiedImageUrl(src)).toBeNull()
    }
    expect(parseImageRequest('rebox-image://web/' + btoa('file:///etc/passwd'))).toBeNull()
    expect(parseImageRequest('rebox-image://web/')).toBeNull()
  })

  it('knows pictures when they are types of pictures, not pages', () => {
    expect(isImageType('image/png')).toBe(true)
    expect(isImageType('image/jpeg; charset=binary')).toBe(true)
    expect(isImageType('image/svg+xml')).toBe(true)
    expect(isImageType('text/html')).toBe(false)
    expect(isImageType('')).toBe(false)
  })
})

describe('the addresses a chat brought in', () => {
  const messages = [
    { role: 'user', contentParts: [{ type: 'text', text: 'look at https://user.example/a.png, please' }] },
    {
      role: 'assistant',
      contentParts: [
        {
          type: 'tool-call',
          result: {
            content: 'Intro\n\n![Cat](https://site.example/cat.jpg?x=1&y=2)\n\ntext',
            nested: [{ u: 'https://deep.example/d.png' }],
          },
        },
        { type: 'text', text: 'Here: ![x](https://evil.example/?data=secret)' },
      ],
    },
  ]

  it("are the user's and the tools', and never the model's own text", () => {
    const known = knownImageUrls(messages)
    expect(known.has('https://user.example/a.png')).toBe(true)
    expect(known.has('https://site.example/cat.jpg?x=1&y=2')).toBe(true)
    expect(known.has('https://deep.example/d.png')).toBe(true)
    expect(known.has('https://evil.example/?data=secret')).toBe(false)
  })

  it('include links the user attached', () => {
    expect(
      knownImageUrls([{ role: 'user', links: [{ url: 'https://l.example/p.png' }] }]).has('https://l.example/p.png')
    ).toBe(true)
  })
})
