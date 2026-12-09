// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { formatSelectionQuote, readMessageSelection } from './SelectionReply'

describe('formatSelectionQuote', () => {
  it('quotes every line and leaves an empty line to answer under', () => {
    expect(formatSelectionQuote('Удачи в следующих проектах!')).toBe('> Удачи в следующих проектах!\n\n')
    expect(formatSelectionQuote('one\ntwo')).toBe('> one\n> two\n\n')
  })

  it('squeezes runs of empty lines, trims the ends and trailing spaces, accepts Windows newlines', () => {
    expect(formatSelectionQuote('\n  first  \r\n\r\n\r\n\r\nsecond\n\n')).toBe('> first\n>\n> second\n\n')
  })
})

describe('readMessageSelection', () => {
  function select(html: string, from: string, to: string) {
    document.body.innerHTML = html
    const a = document.querySelector(from)?.firstChild as Node
    const b = document.querySelector(to)?.firstChild as Node
    const range = document.createRange()
    range.setStart(a, 0)
    range.setEnd(b, (b.textContent ?? '').length)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return selection
  }

  it('reads nothing when nothing is selected', () => {
    document.body.innerHTML = '<div class="msg-content"><p id="a">text</p></div>'
    window.getSelection()?.removeAllRanges()
    expect(readMessageSelection(window.getSelection())).toBeNull()
  })

  it('ignores text outside a message, and a selection across two messages', () => {
    const outside = select('<div><p id="a">in the input box</p></div>', '#a', '#a')
    expect(readMessageSelection(outside)).toBeNull()

    const across = select(
      '<div class="msg-content"><p id="a">first</p></div><div class="msg-content"><p id="b">second</p></div>',
      '#a',
      '#b'
    )
    expect(readMessageSelection(across)).toBeNull()
  })
})
