import type { ScheduledTask } from '@shared/tasks'
import { createMessage, type Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { ReplyDone } from '@/stores/replyEvents'
import { createTaskRunner, type RunnerDeps } from './runner'

const task = (extra: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: 't1',
  name: 'Digest',
  prompt: 'Summarize the news',
  schedule: { kind: 'daily', time: '08:00' },
  enabled: true,
  telegram: true,
  createdAt: 0,
  nextRunAt: 0,
  ...extra,
})

function setup(
  options: {
    reply?: (message: Message, sessionId: string) => ReplyDone | null
    timeoutMs?: number
    chat?: 'missing' | 'busy' | 'ready'
  } = {}
) {
  const listeners = new Set<(r: ReplyDone) => void>()
  const submitted: { sessionId: string; message: Message }[] = []
  const notified: string[] = []
  const created: string[] = []
  const aborted: string[] = []
  const marked: [string, string][] = []
  const deps: RunnerDeps = {
    now: () => 1000,
    createChat: vi.fn(async (name: string) => {
      created.push(name)
      return 'chat-1'
    }),
    prepareChat: vi.fn(async () => options.chat ?? 'ready'),
    getCopilot: vi.fn(async (id: string) =>
      id === 'c1' ? ({ id: 'c1', name: 'Analyst', prompt: 'Be an analyst' } as never) : undefined
    ),
    makeCopilotCall: (c) => ({ id: c.id, name: c.name, prompt: c.prompt }),
    submit: vi.fn(async (sessionId: string, message: Message) => {
      submitted.push({ sessionId, message })
      const reply = options.reply?.(message, sessionId)
      if (reply) setTimeout(() => for_each(listeners, reply), 0)
    }),
    onReplyDone: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    abort: vi.fn(async (id: string) => {
      aborted.push(id)
    }),
    telegramState: async () => ({ answerPrompt: 'Short answers' }),
    notifyTelegram: vi.fn(async (text: string) => {
      notified.push(text)
      return true
    }),
    markTelegram: vi.fn(async (sessionId: string, messageId: string) => {
      marked.push([sessionId, messageId])
    }),
    formatDate: () => 'Dec 12',
    timeoutMs: options.timeoutMs,
  }
  const runRaw = createTaskRunner(deps)
  // most tests expect a run that happened
  const run = async (task: ScheduledTask, ctx: { late: boolean }) => {
    const result = await runRaw(task, ctx)
    if (result === 'busy') throw new Error('the run did not happen')
    return result
  }
  return { deps, run, runRaw, submitted, notified, created, aborted, listeners, marked }
}

function for_each(listeners: Set<(r: ReplyDone) => void>, reply: ReplyDone) {
  for (const l of [...listeners]) l(reply)
}

const answer =
  (text: string, over: Partial<ReplyDone> = {}) =>
  (message: Message, sessionId: string): ReplyDone => {
    const m = createMessage('assistant', text)
    return { sessionId, userMessage: message, message: m, status: 'done', ...over }
  }

describe('running a task', () => {
  it('asks in a new chat marked as scheduled and restricted, and sends the answer to Telegram under the task name', async () => {
    const t = setup({ reply: answer('Three headlines') })
    const outcome = await t.run(task(), { late: false })
    expect(t.created).toEqual(['Digest — Dec 12 #task'])
    expect(t.submitted).toHaveLength(1)
    const sent = t.submitted[0].message
    expect(sent.scheduled).toEqual({ taskId: 't1', taskName: 'Digest', restricted: true, prompt: 'Short answers' })
    expect(sent.copilotCall).toBeUndefined()
    expect(t.notified).toEqual(['⏰ Digest\n\nThree headlines'])
    expect(outcome).toEqual({ at: 1000, status: 'done', sessionId: 'chat-1', telegram: 'sent' })
  })

  it('puts the tag #telegram on the result that was sent, and on nothing when nothing was', async () => {
    const t = setup({ reply: answer('Three headlines') })
    await t.run(task(), { late: false })
    expect(t.marked).toHaveLength(1)
    expect(t.marked[0][0]).toBe('chat-1')
    const quiet = setup({ reply: answer('x') })
    await quiet.run(task({ telegram: false }), { late: false })
    expect(quiet.marked).toEqual([])
    const unsent = setup({ reply: answer('x') })
    ;(unsent.deps.notifyTelegram as ReturnType<typeof vi.fn>).mockResolvedValue(false)
    await unsent.run(task(), { late: false })
    expect(unsent.marked).toEqual([])
  })

  it('does not touch Telegram when the task does not ask for it', async () => {
    const t = setup({ reply: answer('x') })
    const outcome = await t.run(task({ telegram: false }), { late: false })
    expect(t.notified).toEqual([])
    expect(outcome.telegram).toBeUndefined()
    expect(t.submitted[0].message.scheduled?.prompt).toBeUndefined()
  })

  it('puts the copilot on the message, and runs without it when it is gone', async () => {
    const withCopilot = setup({ reply: answer('x') })
    await withCopilot.run(task({ copilotId: 'c1' }), { late: false })
    expect(withCopilot.submitted[0].message.copilotCall).toMatchObject({ name: 'Analyst' })
    const gone = setup({ reply: answer('x') })
    await gone.run(task({ copilotId: 'deleted' }), { late: false })
    expect(gone.submitted[0].message.copilotCall).toBeUndefined()
  })

  it('says in Telegram that a run came late', async () => {
    const t = setup({ reply: answer('x') })
    await t.run(task(), { late: true })
    expect(t.notified[0]).toContain('missed its time')
  })

  it('reports a failed answer, in Telegram too', async () => {
    const failing = (message: Message, sessionId: string): ReplyDone => {
      const m = createMessage('assistant', '')
      m.error = 'Model is overloaded'
      return { sessionId, userMessage: message, message: m, status: 'error' }
    }
    const t = setup({ reply: failing })
    const outcome = await t.run(task(), { late: false })
    expect(outcome).toMatchObject({ status: 'error', error: 'Model is overloaded', sessionId: 'chat-1' })
    expect(t.notified[0]).toContain('⚠️ Model is overloaded')
  })

  it('reports a chat that could not be made or sent', async () => {
    const t = setup()
    ;(t.deps.submit as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('No model is set'))
    const outcome = await t.run(task(), { late: false })
    expect(outcome).toMatchObject({ status: 'error', error: 'No model is set' })
    expect(t.notified[0]).toContain('No model is set')
  })

  it('stops a run that takes too long', async () => {
    const t = setup({ timeoutMs: 20 })
    const outcome = await t.run(task(), { late: false })
    expect(t.aborted).toEqual(['chat-1'])
    expect(outcome).toMatchObject({ status: 'error', error: expect.stringContaining('too long') })
    expect(t.listeners.size).toBe(0)
  })

  it('ignores the answers to other messages and other chats', async () => {
    const t = setup({
      reply: (message, sessionId) => {
        // an answer from another chat arrives first
        setTimeout(() => for_each(t.listeners, { ...answer('foreign')(message, 'other-chat') }), 0)
        return answer('mine')(message, sessionId)
      },
    })
    const outcome = await t.run(task(), { late: false })
    expect(t.notified[0]).toContain('mine')
    expect(outcome.status).toBe('done')
  })

  it('asks in the chat of the task, with a new chapter by default, and makes no chat of its own', async () => {
    const t = setup({ reply: answer('Sunny') })
    const outcome = await t.run(task({ chatId: 'weather-chat', freshChapter: true }), { late: false })
    expect(t.deps.prepareChat).toHaveBeenCalledWith('weather-chat', true)
    expect(t.created).toEqual([])
    expect(t.submitted[0].sessionId).toBe('weather-chat')
    expect(outcome).toMatchObject({ status: 'done', sessionId: 'weather-chat' })
    await t.run(task({ chatId: 'weather-chat', freshChapter: false }), { late: false })
    expect(t.deps.prepareChat).toHaveBeenLastCalledWith('weather-chat', false)
  })

  it('does nothing while the chat is in use, so that the next check tries again', async () => {
    const t = setup({ chat: 'busy' })
    expect(await t.runRaw(task({ chatId: 'c' }), { late: false })).toBe('busy')
    expect(t.submitted).toEqual([])
    expect(t.notified).toEqual([])
  })

  it('reports a chat that is gone, in Telegram too, and does not make another', async () => {
    const t = setup({ chat: 'missing' })
    const outcome = await t.run(task({ chatId: 'gone' }), { late: false })
    expect(outcome).toMatchObject({ status: 'error', error: expect.stringContaining('no longer exists') })
    expect(t.created).toEqual([])
    expect(t.notified[0]).toContain('no longer exists')
  })
})
