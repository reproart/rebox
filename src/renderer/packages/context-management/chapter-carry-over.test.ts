/**
 * @vitest-environment jsdom
 */
import type { Message, Session } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { chapterCarryOver, previousChapter, withCarryOver } from './chapter-carry-over'
import { lastExchanges } from './compaction-split'
import { getCarriedMessages, getContextMessagesForTokenEstimation } from './context-tokens'

// the counter's module pulls in the stores; these two are all it needs from them
vi.mock('@/stores/queryClient', () => ({
  default: { setQueryDefaults: vi.fn(), setQueryData: vi.fn(), getQueryData: vi.fn() },
}))
vi.mock('@/packages/token-estimation/hooks/useTokenEstimation', () => ({ useTokenEstimation: vi.fn() }))

let counter = 0
const msg = (role: Message['role'], text: string, timestamp?: number, extra: Partial<Message> = {}): Message => ({
  id: `m${++counter}`,
  role,
  contentParts: [{ type: 'text', text }],
  timestamp,
  ...extra,
})

/** `n` exchanges: user "qN" then assistant "aN", one minute apart, starting at `t0` */
function chapter(n: number, t0: number, prefix = ''): Message[] {
  const out: Message[] = []
  for (let i = 1; i <= n; i++) {
    out.push(msg('user', `${prefix}q${i}`, t0 + (i - 1) * 120_000))
    out.push(msg('assistant', `${prefix}a${i}`, t0 + (i - 1) * 120_000 + 60_000))
  }
  return out
}

const text = (m: Message) => (m.contentParts[0] as { text: string }).text
const cheap = () => 1 // every message costs one token

describe('lastExchanges', () => {
  it('takes the last N exchanges, with their answers, without system messages and summaries', () => {
    const messages = [msg('system', 'sys'), ...chapter(4, 1000), msg('assistant', 'sum', 1, { isSummary: true })]
    expect(lastExchanges(messages, 2, 100, cheap).map(text)).toEqual(['q3', 'a3', 'q4', 'a4'])
    expect(lastExchanges(messages, 1, 100, cheap).map(text)).toEqual(['q4', 'a4'])
  })

  it('takes fewer exchanges when the budget does not allow, and none when even one is too big', () => {
    const messages = chapter(3, 1000)
    const perMessage = (list: Message[]) => list.length * 10
    expect(lastExchanges(messages, 2, 40, perMessage).map(text)).toEqual(['q2', 'a2', 'q3', 'a3'])
    expect(lastExchanges(messages, 2, 30, perMessage).map(text)).toEqual(['q3', 'a3'])
    expect(lastExchanges(messages, 2, 10, perMessage)).toEqual([])
  })

  it('takes all there is when there are fewer exchanges than asked, and nothing for 0 or an empty chat', () => {
    expect(lastExchanges(chapter(1, 1000), 5, 100, cheap)).toHaveLength(2)
    expect(lastExchanges(chapter(3, 1000), 0, 100, cheap)).toEqual([])
    expect(lastExchanges([], 2, 100, cheap)).toEqual([])
  })

  it('leaves out an answer that failed or is still being written', () => {
    const messages = [...chapter(1, 1000), msg('user', 'q2', 5000), msg('assistant', 'oops', 5100, { error: 'boom' })]
    expect(lastExchanges(messages, 1, 100, cheap).map(text)).toEqual(['q2'])
  })
})

describe('previousChapter', () => {
  it('is the chapter that began last before the current one, whatever the order of the list', () => {
    const first = chapter(2, 1_000_000, 'one-')
    const second = chapter(2, 2_000_000, 'two-')
    const third = chapter(2, 3_000_000, 'three-')
    // the current chapter is the third; the archived ones are in the order they were archived
    expect(
      previousChapter(
        {
          threads: [
            { id: 'a', name: '', messages: first, createdAt: 0 },
            { id: 'b', name: '', messages: second, createdAt: 0 },
          ],
          messages: third,
        },
        third
      )
    ).toBe(second)
    // after Switch to the first chapter: the second and third are archived, the first is current: nothing before it
    expect(
      previousChapter(
        {
          threads: [
            { id: 'b', name: '', messages: second, createdAt: 0 },
            { id: 'c', name: '', messages: third, createdAt: 0 },
          ],
          messages: first,
        },
        first
      )
    ).toBeNull()
    // and when the second is current, the first is what came before
    expect(
      previousChapter(
        {
          threads: [
            { id: 'a', name: '', messages: first, createdAt: 0 },
            { id: 'c', name: '', messages: third, createdAt: 0 },
          ],
          messages: second,
        },
        second
      )
    ).toBe(first)
  })

  it('is none for the only chapter, and for one with no timestamps', () => {
    const only = chapter(2, 1000)
    expect(previousChapter({ messages: only }, only)).toBeNull()
    const noTime = [msg('user', 'q'), msg('assistant', 'a')]
    expect(
      previousChapter({ threads: [{ id: 'a', name: '', messages: only, createdAt: 0 }], messages: noTime }, noTime)
    ).toBeNull()
  })

  it('is the latest of the others for a chapter just started, with nothing in it yet', () => {
    const early = chapter(1, 1000)
    const late = chapter(1, 9000)
    const empty = [msg('system', 'sys')]
    expect(
      previousChapter(
        {
          threads: [
            { id: 'a', name: '', messages: early, createdAt: 0 },
            { id: 'b', name: '', messages: late, createdAt: 0 },
          ],
          messages: empty,
        },
        empty
      )
    ).toBe(late)
  })
})

describe('chapterCarryOver and withCarryOver', () => {
  const earlier = chapter(3, 1_000_000, 'old-')
  const current = [msg('system', 'sys'), ...chapter(1, 5_000_000, 'new-')]
  const session = { threads: [{ id: 'a', name: '', messages: earlier, createdAt: 0 }], messages: current }

  it('carries the last exchanges of the chapter before, after the system message, before the new ones', () => {
    const carried = chapterCarryOver(session, current, 2, 100, cheap)
    expect(carried.map(text)).toEqual(['old-q2', 'old-a2', 'old-q3', 'old-a3'])
    expect(withCarryOver(current, carried).map(text)).toEqual([
      'sys',
      'old-q2',
      'old-a2',
      'old-q3',
      'old-a3',
      'new-q1',
      'new-a1',
    ])
  })

  it('carries nothing when the setting is 0, there is no chapter before, or nothing fits', () => {
    expect(chapterCarryOver(session, current, 0, 100, cheap)).toEqual([])
    expect(chapterCarryOver({ messages: current }, current, 2, 100, cheap)).toEqual([])
    expect(chapterCarryOver(session, current, 2, 0, cheap)).toEqual([])
    expect(withCarryOver(current, [])).toBe(current)
  })

  it('works for a chapter without a system message', () => {
    const bare = chapter(1, 5_000_000, 'bare-')
    const carried = chapterCarryOver({ threads: session.threads, messages: bare }, bare, 1, 100, cheap)
    expect(withCarryOver(bare, carried).map(text)).toEqual(['old-q3', 'old-a3', 'bare-q1', 'bare-a1'])
  })
})

describe('the token counter and a new chapter', () => {
  const sessionOf = (messages: Message[], threads: { messages: Message[] }[]) =>
    ({ id: 's', name: 'chat', messages, threads }) as unknown as Session

  it('counts the carried exchanges of the previous chapter in the context, so that switching chapters changes it', () => {
    const old = chapter(3, 1000, 'old-')
    const fresh = chapter(1, 10_000_000, 'new-')
    const carryOver = { keepExchanges: 2, budgetTokens: 100_000 }
    const session = sessionOf(fresh, [{ messages: old }])

    expect(getCarriedMessages(session, carryOver).map(text)).toEqual(['old-q2', 'old-a2', 'old-q3', 'old-a3'])
    expect(getContextMessagesForTokenEstimation(session, { carryOver }).map(text)).toEqual([
      'old-q2',
      'old-a2',
      'old-q3',
      'old-a3',
      'new-q1',
      'new-a1',
    ])
    // without the option, or with 0 exchanges, only the chapter itself
    expect(getContextMessagesForTokenEstimation(session).map(text)).toEqual(['new-q1', 'new-a1'])
    expect(getCarriedMessages(session, { keepExchanges: 0, budgetTokens: 100_000 })).toEqual([])

    // after Switch the older chapter is the current one: nothing before it, so nothing carried
    const switched = sessionOf(old, [{ messages: fresh }])
    expect(getContextMessagesForTokenEstimation(switched, { carryOver }).map(text)).toEqual([
      'old-q1',
      'old-a1',
      'old-q2',
      'old-a2',
      'old-q3',
      'old-a3',
    ])
  })
})
