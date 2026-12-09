// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const { SelectionReply } = await import('./SelectionReply')
const { uiStore } = await import('@/stores/uiStore')

function select(text: string) {
  document.body.insertAdjacentHTML('beforeend', `<div class="msg-content"><p id="p">${text}</p></div>`)
  const node = document.getElementById('p')?.firstChild as Node
  const range = document.createRange()
  range.setStart(node, 0)
  range.setEnd(node, text.length)
  // jsdom has no layout: the first line of the selection is a rectangle in the middle of the page
  const rect = { top: 300, bottom: 320, left: 100, right: 400, width: 300, height: 20 } as DOMRect
  range.getClientRects = () => [rect] as unknown as DOMRectList
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const released = () =>
  act(async () => {
    fireEvent.mouseUp(document.body)
    await new Promise((r) => setTimeout(r, 10))
  })

beforeEach(() => uiStore.getState().setQuote(''))
afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
})

describe('SelectionReply', () => {
  it('shows Reply for a selection in a message and puts it into the input box as a quote', async () => {
    render(<SelectionReply />)
    expect(screen.queryByText('Reply')).toBeNull()
    select('Удачи в следующих проектах!')
    await released()
    const button = screen.getByText('Reply').closest('button') as HTMLButtonElement
    expect(button.style.top).toBe('258px') // above the first line: 300 - 36 - 6
    fireEvent.click(button)
    expect(uiStore.getState().quote).toBe('> Удачи в следующих проектах!\n\n')
    expect(screen.queryByText('Reply')).toBeNull()
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('goes away when the selection is cleared or the page is clicked', async () => {
    render(<SelectionReply />)
    select('some text')
    await released()
    expect(screen.queryByText('Reply')).not.toBeNull()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText('Reply')).toBeNull()
  })

  it('is not shown for text outside a message', async () => {
    render(<SelectionReply />)
    document.body.insertAdjacentHTML('beforeend', '<textarea id="t">typed by the user</textarea><p id="q">plain</p>')
    const node = document.getElementById('q')?.firstChild as Node
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, 5)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    await released()
    expect(screen.queryByText('Reply')).toBeNull()
  })
})
