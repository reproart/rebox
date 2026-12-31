// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const saveNote = vi.fn(async (text: string, _source?: unknown) => ({ id: 'n', text, createdAt: 1 }))
vi.mock('@/hooks/useNotes', () => ({ saveNote: (text: string, source?: unknown) => saveNote(text, source as never) }))
const HOME = '# Home\n- [ ] tiles\n#project #home'
const change = vi.fn(async (_p: unknown, edit: (text: string) => string | null) => edit(HOME) !== null)
vi.mock('@/hooks/useProjects', async () => {
  const { parseProject } = await import('@shared/projects')
  return { useProjects: () => ({ projects: [parseProject('# Home\n- [ ] tiles\n#project #home')], change }) }
})
vi.mock('@/stores/chatStore', () => ({
  useSession: (id: string | null) => ({ session: id === 's2' ? { id, name: 'Tiles #home' } : null }),
  getSession: async (id: string) => (id === 's1' ? { id, name: 'My chat' } : null),
}))
const toasts: string[] = []
vi.mock('@/stores/toastActions', () => ({ add: (text: string) => toasts.push(text) }))

const { SelectionReply } = await import('./SelectionReply')
const { uiStore } = await import('@/stores/uiStore')

function select(text: string, attrs = '') {
  document.body.insertAdjacentHTML('beforeend', `<div class="msg-content" ${attrs}><p id="p">${text}</p></div>`)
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

beforeEach(() => {
  uiStore.getState().setQuote('')
  saveNote.mockClear()
  toasts.length = 0
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
})

describe('SelectionReply', () => {
  it('puts the selection on the to-do list of the project, and only in a chat of one', async () => {
    render(<SelectionReply />)
    select('Call the **electrician**', 'data-session-id="s1"')
    await released()
    expect(screen.queryByText('To do')).toBeNull()
    document.body.querySelector('.msg-content')?.remove()
    select('Call the **electrician**', 'data-session-id="s2"')
    await released()
    await act(async () => {
      fireEvent.click(screen.getByText('To do').closest('button') as HTMLButtonElement)
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(change.mock.calls[0][1](HOME)).toBe('# Home\n- [ ] tiles\n- [ ] Call the electrician\n#project #home')
    expect(toasts).toEqual(['To do in "{{name}}": {{what}}'])
  })

  it('shows Reply for a selection in a message and puts it into the input box as a quote', async () => {
    render(<SelectionReply />)
    expect(screen.queryByText('Reply')).toBeNull()
    select('Удачи в следующих проектах!')
    await released()
    const bar = screen.getByText('Reply').closest('div') as HTMLElement
    expect(bar.style.top).toBe('258px') // above the first line: 300 - 36 - 6
    fireEvent.click(screen.getByText('Reply').closest('button') as HTMLButtonElement)
    expect(uiStore.getState().quote).toBe('> Удачи в следующих проектах!\n\n')
    expect(screen.queryByText('Reply')).toBeNull()
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('saves the selection as a note with the chat and message it came from, and says so', async () => {
    render(<SelectionReply />)
    select('Важное решение: берём вариант B', 'data-session-id="s1" data-message-id="m7"')
    await released()
    await act(async () => {
      fireEvent.click(screen.getByText('Note').closest('button') as HTMLButtonElement)
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(saveNote).toHaveBeenCalledWith('Важное решение: берём вариант B', {
      sessionId: 's1',
      sessionName: 'My chat',
      messageId: 'm7',
    })
    expect(toasts).toEqual(['Saved to notes'])
    expect(uiStore.getState().quote).toBe('') // it is not a reply
    expect(screen.queryByText('Note')).toBeNull()
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('saves the Markdown of the selection, so that links and lists are not lost', async () => {
    render(<SelectionReply />)
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="msg-content" data-session-id="s1" data-message-id="m1" id="m"><ol><li><strong>Explore</strong></li></ol><p>See <a href="https://example.com/a">the article</a> and <a href="https://example.com/b">the thread</a></p></div>'
    )
    const range = document.createRange()
    range.selectNodeContents(document.getElementById('m') as Node)
    const rect = { top: 300, bottom: 320, left: 100, right: 400, width: 300, height: 20 } as DOMRect
    range.getClientRects = () => [rect] as unknown as DOMRectList
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    await released()
    await act(async () => {
      fireEvent.click(screen.getByText('Note').closest('button') as HTMLButtonElement)
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(saveNote.mock.calls[0][0]).toBe(
      '1. **Explore**\n\nSee [the article](https://example.com/a) and [the thread](https://example.com/b)'
    )
    // Reply still quotes the plain text
    expect(uiStore.getState().quote).toBe('')
  })

  it('saves a note without a source when the message has no marks', async () => {
    render(<SelectionReply />)
    select('plain text')
    await released()
    await act(async () => {
      fireEvent.click(screen.getByText('Note').closest('button') as HTMLButtonElement)
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(saveNote).toHaveBeenCalledWith('plain text', undefined)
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
