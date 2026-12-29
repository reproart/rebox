import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { ReplyDone } from '@/stores/replyEvents'
import { createModelRun, type ModelRunDeps } from './model-run'

function deps(over: Partial<ModelRunDeps> = {}) {
  const listeners = new Set<(r: ReplyDone) => void>()
  const submitted: { sessionId: string; message: Message }[] = []
  const d: ModelRunDeps = {
    now: () => 0,
    createChat: async () => 'new-chat',
    prepareChat: async () => 'ready',
    getCopilot: async () => undefined,
    makeCopilotCall: vi.fn(),
    submit: async (sessionId, message) => {
      submitted.push({ sessionId, message })
      queueMicrotask(() => {
        for (const l of [...listeners]) {
          l({
            sessionId,
            userMessage: message,
            status: 'done',
            message: { id: 'a', role: 'assistant', contentParts: [{ type: 'text', text: 'it is hot' }] } as Message,
          })
        }
      })
    },
    onReplyDone: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    abort: vi.fn(async () => undefined),
    answerText: (m) => (m.contentParts?.[0] as { text: string }).text,
    formatDate: () => 'now',
    ...over,
  }
  return { d, submitted }
}

const req = (extra = {}) => ({
  runId: 'r',
  reaction: { id: 'x', name: 'Hot', trusted: false, ...extra },
  message: 'Explain.\n<event>\n30\n</event>',
})

describe('the model step of a reaction', () => {
  it('asks in a new chat, restricted, marked as an untrusted event; answers with the text', async () => {
    const { d, submitted } = deps()
    expect(await createModelRun(d)(req())).toEqual({ ok: true, answer: 'it is hot', sessionId: 'new-chat' })
    expect(submitted[0].message.scheduled).toEqual({
      taskId: 'x',
      taskName: '⚡ Hot',
      restricted: true,
      event: { trusted: false },
    })
  })

  it("the reaction's chat: refused when it is gone or busy", async () => {
    expect(await createModelRun(deps({ prepareChat: async () => 'missing' }).d)(req({ chatId: 'c' }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no longer exists/),
    })
    expect(await createModelRun(deps({ prepareChat: async () => 'busy' }).d)(req({ chatId: 'c' }))).toMatchObject({
      ok: false,
    })
  })

  it('a timeout stops the answer', async () => {
    const { d } = deps({ submit: async () => undefined, timeoutMs: 20 })
    expect(await createModelRun(d)(req())).toEqual({
      ok: false,
      error: expect.stringMatching(/too long/),
      sessionId: 'new-chat',
    })
    expect(d.abort).toHaveBeenCalledWith('new-chat')
  })

  it('never rejects: a failure is a result', async () => {
    const { d } = deps({ createChat: async () => Promise.reject(new Error('disk full')) })
    expect(await createModelRun(d)(req())).toEqual({ ok: false, error: 'disk full' })
  })
})
