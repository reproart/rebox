import type { TelegramIncoming, TelegramStatus } from '@shared/telegram'
import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { ReplyDone } from '@/stores/replyEvents'
import { createTelegramBridge, replyText } from './bridge'

const status = (over: Partial<TelegramStatus> = {}): TelegramStatus => ({
  state: 'connected',
  sessionId: 'chat-1',
  restrictedTools: true,
  mirrorAll: false,
  answerPrompt: '',
  pending: 0,
  ...over,
})

const assistant = (text: string, extra: Partial<Message> = {}): Message => ({
  id: 'a1',
  role: 'assistant',
  contentParts: [{ type: 'text', text }],
  ...extra,
})

function setup(options: { exists?: boolean; generating?: boolean; initial?: TelegramStatus; sent?: boolean } = {}) {
  const marks: [string, string | undefined][] = []
  let incoming: (i: TelegramIncoming) => void = () => {}
  let onStatus: (s: TelegramStatus) => void = () => {}
  let replyDone: (r: ReplyDone) => void = () => {}
  const calls: { channel: string; args: unknown[] }[] = []
  const submitted: { sessionId: string; message: Message }[] = []
  const state = {
    generating: options.generating ?? false,
    exists: options.exists ?? true,
    failSubmit: undefined as Error | undefined,
  }
  const bridge = createTelegramBridge({
    onIncoming: (cb) => {
      incoming = cb
      return () => {}
    },
    onStatus: (cb) => {
      onStatus = cb
      return () => {}
    },
    onReplyDone: (cb) => {
      replyDone = cb
      return () => {}
    },
    invoke: async (channel, ...args) => {
      calls.push({ channel, args })
      if (channel === 'telegram:reply') return options.sent ?? false
      return channel === 'telegram:ready' ? (options.initial ?? status()) : undefined
    },
    sessionExists: async () => state.exists,
    isGenerating: async () => state.generating,
    submit: async (sessionId, message) => {
      if (state.failSubmit) throw state.failSubmit
      submitted.push({ sessionId, message })
    },
    mark: async (sessionId, messageId) => {
      marks.push([sessionId, messageId])
    },
  })
  const replies = () =>
    calls.filter((c) => c.channel === 'telegram:reply').map((c) => c.args[0] as { text: string; origin: string })
  const busy = () => calls.filter((c) => c.channel === 'telegram:busy').map((c) => c.args[1])
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return {
    bridge,
    push: (i: TelegramIncoming) => incoming(i),
    onStatus: (s: TelegramStatus) => onStatus(s),
    done: (r: ReplyDone) => replyDone(r),
    submitted,
    marks,
    replies,
    busy,
    state,
    settle,
  }
}

const incoming = (text: string, restricted = true, prompt = 'Be brief.'): TelegramIncoming => ({
  sessionId: 'chat-1',
  text,
  restricted,
  prompt,
})

describe('replyText', () => {
  it('is the answer text, without reasoning and <think> blocks', () => {
    expect(replyText({ message: assistant('<think>hmm</think>The answer.'), status: 'done' })).toBe('The answer.')
    expect(
      replyText({
        message: {
          ...assistant('x'),
          contentParts: [
            { type: 'reasoning', text: 'secret' },
            { type: 'text', text: 'Final.' },
          ],
        },
        status: 'done',
      })
    ).toBe('Final.')
  })

  it('says so for a failed, stopped or empty answer', () => {
    expect(replyText({ message: assistant('', { error: 'Rate limit' }), status: 'error' })).toBe('⚠️ Rate limit')
    expect(replyText({ message: assistant(''), status: 'aborted' })).toContain('stopped')
    expect(replyText({ message: assistant('   '), status: 'done' })).toContain('no text')
  })
})

describe('the bridge', () => {
  it('puts a Telegram message into its chat, marked and restricted', async () => {
    const t = setup()
    await t.bridge.start()
    t.push(incoming('What is new?'))
    await t.settle()
    expect(t.submitted).toHaveLength(1)
    expect(t.submitted[0].sessionId).toBe('chat-1')
    expect(t.submitted[0].message).toMatchObject({ role: 'user', telegram: { restricted: true, prompt: 'Be brief.' } })
    expect(t.submitted[0].message.contentParts).toEqual([{ type: 'text', text: 'What is new?' }])
    expect(t.busy()).toEqual([true])
  })

  it('sends the answer back, stops "typing", and takes the next message in order', async () => {
    const t = setup()
    await t.bridge.start()
    t.push(incoming('first'))
    t.push(incoming('second', false))
    await t.settle()
    expect(t.submitted.map((s) => s.message.contentParts[0])).toEqual([{ type: 'text', text: 'first' }]) // the second waits
    const first = t.submitted[0].message
    t.done({ sessionId: 'chat-1', userMessage: first, message: assistant('Answer one'), status: 'done' })
    await t.settle()
    expect(t.replies()).toEqual([{ sessionId: 'chat-1', origin: 'telegram', text: 'Answer one' }])
    expect(t.submitted).toHaveLength(2)
    expect(t.submitted[1].message.telegram).toEqual({ restricted: false, prompt: 'Be brief.' })
    expect(t.busy()).toEqual([true, false, true])
  })

  it('waits while the chat is busy with something typed on the computer', async () => {
    const t = setup({ generating: true })
    await t.bridge.start()
    t.push(incoming('hello'))
    await t.settle()
    expect(t.submitted).toEqual([])
    expect(t.bridge.queued).toBe(1)
    t.state.generating = false
    await t.bridge.drain()
    expect(t.submitted).toHaveLength(1)
  })

  it('reports a failed answer to Telegram', async () => {
    const t = setup()
    await t.bridge.start()
    t.push(incoming('hello'))
    await t.settle()
    t.done({
      sessionId: 'chat-1',
      userMessage: t.submitted[0].message,
      message: assistant('', { error: 'No API key' }),
      status: 'error',
    })
    await t.settle()
    expect(t.replies()[0].text).toBe('⚠️ No API key')
  })

  it('tells Telegram when the chat is gone, and when sending fails', async () => {
    const gone = setup({ exists: false })
    await gone.bridge.start()
    gone.push(incoming('hello'))
    await gone.settle()
    expect(gone.submitted).toEqual([])
    expect(gone.replies()[0].text).toContain('no longer exists')

    const broken = setup()
    broken.state.failSubmit = new Error('Compaction failed')
    await broken.bridge.start()
    broken.push(incoming('hello'))
    await broken.settle()
    expect(broken.replies()[0].text).toBe('⚠️ Compaction failed')
    expect(broken.busy()).toEqual([true, false])
  })

  it('does not forward an answer to a message typed on the computer, unless everything is mirrored', async () => {
    const t = setup()
    await t.bridge.start()
    const typed: Message = { id: 'u9', role: 'user', contentParts: [{ type: 'text', text: 'typed here' }] }
    t.done({ sessionId: 'chat-1', userMessage: typed, message: assistant('local answer'), status: 'done' })
    await t.settle()
    expect(t.replies()).toEqual([])

    t.onStatus(status({ mirrorAll: true }))
    t.done({ sessionId: 'chat-1', userMessage: typed, message: assistant('local answer'), status: 'done' })
    await t.settle()
    expect(t.replies()).toEqual([{ sessionId: 'chat-1', origin: 'local', text: 'local answer' }])
  })

  it('mirrors only the linked chat, only while connected, and never a stopped answer', async () => {
    const t = setup({ initial: status({ mirrorAll: true }) })
    await t.bridge.start()
    const typed: Message = { id: 'u9', role: 'user', contentParts: [{ type: 'text', text: 'x' }] }
    t.done({ sessionId: 'other-chat', userMessage: typed, message: assistant('a'), status: 'done' })
    t.done({ sessionId: 'chat-1', userMessage: typed, message: assistant(''), status: 'aborted' })
    t.onStatus(status({ mirrorAll: true, state: 'error' }))
    t.done({ sessionId: 'chat-1', userMessage: typed, message: assistant('b'), status: 'done' })
    await t.settle()
    expect(t.replies()).toEqual([])
  })

  it('a regenerated answer to a Telegram message does not go to Telegram by itself', async () => {
    const t = setup()
    await t.bridge.start()
    const old: Message = {
      id: 'u5',
      role: 'user',
      contentParts: [{ type: 'text', text: 'x' }],
      telegram: { restricted: true },
    }
    t.done({ sessionId: 'chat-1', userMessage: old, message: assistant('again'), status: 'done' })
    await t.settle()
    expect(t.replies()).toEqual([])
  })
})

describe('the tag #telegram', () => {
  it('goes on the chat when a message comes, and on the answer once it was sent', async () => {
    const t = setup({ sent: true })
    await t.bridge.start()
    t.push(incoming('hello'))
    await t.settle()
    expect(t.marks).toEqual([['chat-1', undefined]])
    t.done({
      sessionId: 'chat-1',
      userMessage: t.submitted[0].message,
      message: assistant('Hi!', { id: 'a-sent' }),
      status: 'done',
    })
    await t.settle()
    expect(t.marks).toContainEqual(['chat-1', 'a-sent'])
  })

  it('is not put on an answer that did not go to Telegram', async () => {
    const t = setup({ sent: false })
    await t.bridge.start()
    t.push(incoming('hello'))
    await t.settle()
    t.done({
      sessionId: 'chat-1',
      userMessage: t.submitted[0].message,
      message: assistant('Hi!', { id: 'a-not' }),
      status: 'done',
    })
    await t.settle()
    expect(t.marks.some(([, id]) => id === 'a-not')).toBe(false)
  })

  it('goes on the chat the bot is linked to as soon as it is connected, once', async () => {
    const t = setup()
    await t.bridge.start()
    t.onStatus(status())
    t.onStatus(status())
    t.onStatus(status({ sessionId: 'chat-2' }))
    t.onStatus(status({ state: 'connecting', sessionId: 'chat-3' }))
    expect(t.marks).toEqual([
      ['chat-1', undefined],
      ['chat-2', undefined],
    ])
  })
})
