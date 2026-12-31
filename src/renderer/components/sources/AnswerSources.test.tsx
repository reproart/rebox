// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { Message, Session } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  ui: {} as Record<string, unknown>,
  passage: null as unknown,
  openFile: vi.fn(async () => ({}) as { error?: string }),
  toast: vi.fn(),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, v?: Record<string, unknown>) => k.replace(/\{\{(\w+)\}\}/g, (_, n) => String(v?.[n])),
  }),
}))
vi.mock('@/stores/uiStore', () => ({ useUIStore: (pick: (s: unknown) => unknown) => pick(h.ui) }))
vi.mock('@/stores/toastActions', () => ({ add: h.toast }))
vi.mock('@/stores/sessionHelpers', () => ({ getAllMessageList: (s: Session) => s.messages }))
vi.mock('@/hooks/useScreenChange', () => ({ useIsSmallScreen: () => false }))
vi.mock('@/platform', () => ({
  default: {
    type: 'desktop',
    getKnowledgeBaseController: () => ({ readPassage: async () => h.passage, openFile: h.openFile }),
  },
}))
vi.mock('@/components/AnswerImage', () => ({ AnswerImage: () => null }))
vi.mock('@/components/Artifact', () => ({ isRenderableCodeLanguage: () => false }))

const { default: Markdown } = await import('@/components/Markdown')
const { AnswerSources, useAnswerSources } = await import('./AnswerSources')
const { SourcePanel } = await import('./SourcePanel')

const hit = (source: number, fileId: number, text: string) => ({
  source,
  fileId,
  filename: `doc-${fileId}.pdf`,
  section: 'Lease › Deposit',
  chunkIndexes: [fileId],
  text,
})
const answer = (text: string): Message =>
  ({
    id: 'm',
    role: 'assistant',
    contentParts: [
      {
        type: 'tool-call',
        state: 'result',
        toolCallId: 'c',
        toolName: 'query_knowledge_base',
        args: {},
        result: [hit(1, 5, 'Give 60 days of notice.'), hit(2, 6, 'The deposit is returned in 10 days.')],
      },
      { type: 'text', text },
    ],
  }) as Message

const opened: unknown[] = []
const Text = ({ message, text }: { message: Message; text: string }) => (
  <Markdown sources={useAnswerSources('s', message)}>{text}</Markdown>
)
const show = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>{node}</MantineProvider>
    </QueryClientProvider>
  )

beforeEach(() => {
  opened.length = 0
  h.passage = null
  h.toast.mockClear()
  h.ui = { source: null, openSource: (x: unknown) => opened.push(x), closeSource: vi.fn() }
  Element.prototype.scrollIntoView = () => undefined
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

describe('the numbers in an answer', () => {
  const text = 'Tell them early [1]. The money comes in 10 days [2]. See [7], `a[1]` and [link](https://x.y).'
  it('open their source with the statement they stand after; an unknown number and code are only text', () => {
    show(<Text message={answer(text)} text={text} />)
    const numbers = screen.getAllByRole('button')
    expect(numbers.map((n) => n.textContent)).toEqual(['1', '2'])
    expect(document.body.textContent).toContain('See [7], a[1] and link')
    fireEvent.click(numbers[1])
    expect(opened).toEqual([{ sessionId: 's', messageId: 'm', at: 1, claim: 'The money comes in 10 days' }])
  })
})

describe('the line under an answer', () => {
  it('names the sources it cites', () => {
    show(<AnswerSources sessionId="s" message={answer('In 10 days [2].')} />)
    expect(screen.getByTestId('answer-sources').textContent).toBe('2doc-6')
    fireEvent.click(screen.getByRole('button'))
    expect(opened).toEqual([{ sessionId: 's', messageId: 'm', at: 0, claim: 'In 10 days' }])
  })
  it('says what was read when no number was given, and nothing without a base', () => {
    show(<AnswerSources sessionId="s" message={answer('In 10 days.')} />)
    expect(screen.getByTestId('answer-sources').textContent).toBe('The model read:doc-5doc-6')
    cleanup()
    show(<AnswerSources sessionId="s" message={{ id: 'x', role: 'assistant', contentParts: [] }} />)
    expect(screen.queryByTestId('answer-sources')).toBeNull()
  })
})

describe('the panel', () => {
  const session = { id: 's', messages: [answer('Early [1]. In 10 days [2].')] } as unknown as Session
  const at = (n: number) => {
    h.ui.source = { sessionId: 's', messageId: 'm', at: n, claim: '' }
  }
  it('shows the passage in its document, and steps to the next', async () => {
    at(0)
    h.passage = {
      base: 'Papers #home',
      text: 'Give 60 days of notice.',
      before: 'Before it',
      after: 'After it',
      canOpen: true,
    }
    show(<SourcePanel session={session} />)
    expect(await screen.findByText('After it')).toBeTruthy()
    expect(screen.getByText('Papers › Lease › Deposit')).toBeTruthy()
    expect(screen.queryByTestId('source-note')).toBeNull()
    fireEvent.click(screen.getByLabelText('Next source'))
    expect(opened).toMatchObject([{ at: 1 }])
    h.openFile.mockResolvedValueOnce({ error: 'not_found' })
    fireEvent.click(screen.getByText('Open the file'))
    await vi.waitFor(() => expect(h.toast).toHaveBeenCalled())
  })
  it('says when the document is gone or has changed, and shows what was read', async () => {
    at(1)
    show(<SourcePanel session={session} />)
    expect((await screen.findByTestId('source-note')).textContent).toContain('no longer in the base')
    expect(screen.getByTestId('source-passage').textContent).toContain('returned in 10 days')
    cleanup()
    h.passage = { base: 'Papers', text: 'Something else', before: 'Before it', after: '', canOpen: true }
    show(<SourcePanel session={session} />)
    expect((await screen.findByTestId('source-note')).textContent).toContain('has changed')
    expect(screen.queryByText('Before it')).toBeNull()
  })
  it('is not there for another chat', () => {
    at(0)
    show(<SourcePanel session={{ ...session, id: 'other' }} />)
    expect(screen.queryByTestId('source-panel')).toBeNull()
  })
})
