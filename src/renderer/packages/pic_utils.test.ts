// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { svgMarkupToImage } from './pic_utils'

const decode = (src: string) => decodeURIComponent(escape(atob(src.split(',')[1])))

describe('svgMarkupToImage', () => {
  it('makes well-formed XML of HTML-ish SVG and sizes it by the viewBox', () => {
    const svg =
      '<svg id="m1" width="100%" style="max-width: 320.5px;" viewBox="0 0 320.5 140"><g><foreignObject><div>a<br>b</div></foreignObject></g></svg>'
    const { src, width } = svgMarkupToImage(svg)
    expect(src.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(width).toBe(321)
    const xml = decode(src)
    expect(xml).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(xml).toContain('width="321"')
    expect(xml).toContain('height="140"')
    expect(xml).not.toContain('style=')
    expect(new DOMParser().parseFromString(xml, 'image/svg+xml').querySelector('parsererror')).toBeNull()
  })

  it('keeps a single xmlns when the markup already has one, as Mermaid writes it', () => {
    const xml = decode(
      svgMarkupToImage('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>A &amp; B</text></svg>').src
    )
    expect(xml.match(/xmlns=/g)).toHaveLength(1)
    expect(new DOMParser().parseFromString(xml, 'image/svg+xml').querySelector('parsererror')).toBeNull()
  })

  it('throws when there is no svg', () => {
    expect(() => svgMarkupToImage('<div>no diagram</div>')).toThrow(/no svg/)
  })
})
