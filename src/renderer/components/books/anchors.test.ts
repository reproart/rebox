// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { anchorOf, rangeFor } from './anchors'

function chapter(html: string) {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  return root
}
function select(root: Element, selector: string, from: number, to: number) {
  const node = root.querySelector(selector)?.firstChild as Text
  const range = document.createRange()
  range.setStart(node, from)
  range.setEnd(node, to)
  return range
}

describe('anchors of a highlight', () => {
  const html = '<p>The Rabbit says hello.</p><p>Then the rabbit leaves and the Rabbit returns.</p>'

  it('keep the words and their surroundings, and find the same place when the chapter is drawn again', () => {
    const root = chapter(html)
    const anchor = anchorOf(root, select(root, 'p:nth-child(2)', 31, 37)) // the second "Rabbit" of the second paragraph
    expect(anchor).toMatchObject({ text: 'Rabbit' })
    const again = chapter(html)
    const found = rangeFor(again, anchor!)
    expect(found?.toString()).toBe('Rabbit')
    // it is the last of the three, not the first: the surroundings tell them apart
    expect(found?.startOffset).toBe(31)
    expect(found?.startContainer.parentElement?.textContent).toContain('Then the rabbit')
  })

  it('cover words that stand in several elements', () => {
    const root = chapter('<p>Alice was <em>very</em> tired of sitting.</p>')
    const range = document.createRange()
    range.setStart(root.querySelector('p')!.firstChild!, 6)
    range.setEnd(root.querySelector('p')!.lastChild!, 6)
    const anchor = anchorOf(root, range)
    expect(anchor?.text).toBe('was very tired')
    expect(rangeFor(chapter('<p>Alice was <em>very</em> tired of sitting.</p>'), anchor!)?.toString()).toBe(
      'was very tired'
    )
  })

  it('are found by the words alone when the text around them changed, and lost when the words are gone', () => {
    const root = chapter(html)
    const anchor = anchorOf(root, select(root, 'p:nth-child(1)', 4, 10))! // "Rabbit"
    const changed = chapter('<p>A different start. The Rabbit says something else.</p>')
    expect(rangeFor(changed, anchor)?.toString()).toBe('Rabbit')
    expect(rangeFor(chapter('<p>Nothing alike.</p>'), anchor)).toBeNull()
  })

  it('are none for a range outside the chapter or an empty one', () => {
    const root = chapter(html)
    const other = chapter('<p>elsewhere</p>')
    expect(anchorOf(root, select(other, 'p', 0, 5))).toBeNull()
    expect(anchorOf(root, select(root, 'p', 3, 3))).toBeNull()
  })
})
