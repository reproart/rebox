import { withoutCitations } from '@shared/sources'
import { type Artifact, artifactSummary, currentVersion } from '@shared/artifacts'
import { hasAllTags, normalizeTag } from '@shared/tags'
import { type Note, searchNotes } from '@shared/notes'
import { cleanApiSettings, type LocalApiFailure, type LocalApiOp } from '@shared/local-api'
import type { ScheduledTask } from '@shared/tasks'
import { type CopilotDetail, createMessage, type Message } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import type { ReplyDone } from '@/stores/replyEvents'

/**
 * What the window does for each request of the local API (see shared/local-api.ts and docs/local-api.md). Everything
 * outside comes in through `HandlerDeps`, so this is tested without the stores.
 */

export interface HandlerDeps {
  appVersion: string
  listChats(): Promise<{ id: string; name: string; type?: string; hidden?: boolean; starred?: boolean }[]>
  /** a new chat; the API marks it as its own, which is what lets the API delete it later */
  createChat(name?: string): Promise<{ id: string; name: string }>
  getMessages(chatId: string): Promise<Message[] | null>
  /** the artifacts of the chat (Core), null when there is no such chat */
  getArtifacts(chatId: string): Promise<Artifact[] | null>
  findCopilot(idOrName: string): Promise<CopilotDetail | undefined>
  makeCopilotCall(copilot: CopilotDetail): NonNullable<Message['copilotCall']>
  /** inserts the message and, when asked, makes the answer; resolves when that is over */
  submit(chatId: string, message: Message, needGenerating: boolean): Promise<void>
  /** moves the chat on to a new chapter; resolves with the number of chapters it has now */
  startChapter(chatId: string): Promise<number>
  /** changes the words of a message, as an edit by hand does (what was found for the old words is dropped) */
  editText(chatId: string, message: Message, text: string): Promise<void>
  /** answers a user message again in a new fork ("Save & Resend"); resolves when that is over */
  resend(chatId: string, messageId: string): Promise<void>
  /** makes a new answer in place of the one of this assistant message, in a new fork; resolves when that is over */
  regenerate(chatId: string, message: Message): Promise<void>
  isApiChat(chatId: string): Promise<boolean>
  deleteChat(chatId: string): Promise<void>
  deleteNote(id: string): Promise<'deleted' | 'not_found' | 'not_api'>
  getSettings(): Record<string, unknown>
  setSettings(patch: Record<string, string | boolean | null>): void
  listTasks(): Promise<ScheduledTask[]>
  runTask(id: string): Promise<'ran' | 'busy' | 'missing'>
  onReplyDone(listener: (reply: ReplyDone) => void): () => void
  abort(chatId: string): Promise<void>
  addNote(text: string, chatName?: string): Promise<Note | null>
  getNotes(): Promise<Note[]>
  lastRequests(count: number): unknown[]
  now(): number
}

export type HandlerResult = { ok: true; result: unknown } | { ok: false; error: LocalApiFailure }

const fail = (status: number, code: string, message: string): HandlerResult => ({
  ok: false,
  error: { status, code, message },
})
const ok = (result: unknown): HandlerResult => ({ ok: true, result })

const NO_CHAT = 'No chat with this id. List the chats with GET /v1/chats.'
const BUSY = 'An answer is being given in this chat. Wait for it, or use another chat.'

/** What the model said, without its reasoning */
export function answerText(message: Message): string {
  return withoutCitations(getMessageText(message, false, false), message)
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .trim()
}

function originOf(m: Message): 'api' | 'telegram' | 'task' | undefined {
  return m.api ? 'api' : m.telegram ? 'telegram' : m.scheduled ? 'task' : undefined
}

/** The names of the tools an answer called, in order (a name once per call) */
export function toolNamesOf(m: Message): string[] {
  if (m.role !== 'assistant') return []
  return (m.contentParts ?? [])
    .filter((p): p is Extract<typeof p, { type: 'tool-call' }> => p.type === 'tool-call')
    .map((p) => p.toolName)
    .slice(0, 100)
}

/** What the provider counted for an answer: input and output tokens, and how many input tokens came from its cache */
export function usageOf(m: Message): { input: number; output: number; cached?: number } | undefined {
  if (m.role !== 'assistant' || !m.usage) return undefined
  const u = m.usage as { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number }
  if (typeof u.inputTokens !== 'number' && typeof u.outputTokens !== 'number') return undefined
  return {
    input: u.inputTokens ?? 0,
    output: u.outputTokens ?? 0,
    ...(typeof u.cachedInputTokens === 'number' ? { cached: u.cachedInputTokens } : {}),
  }
}

function describeMessage(m: Message) {
  const origin = originOf(m)
  const tools = toolNamesOf(m)
  const usage = usageOf(m)
  return {
    id: m.id,
    role: m.role,
    text: m.role === 'assistant' ? answerText(m) : getMessageText(m),
    ...(m.timestamp ? { createdAt: m.timestamp } : {}),
    ...(origin ? { origin } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(usage ? { usage } : {}),
    ...(m.generating ? { generating: true } : {}),
    ...(m.role === 'user' && m.recall ? { memory: m.recall.hits.length } : {}),
  }
}

/** The settings as the API shows them: what is in force, with the defaults filled in */
export function effectiveSettings(s: Record<string, unknown>) {
  return {
    chatMemory: (s.chatMemory as string | undefined) ?? 'chat',
    notesForModel: s.notesForModel === true,
    newChatsWebSearch: (s.newChatsWebSearch as boolean | undefined) ?? null,
    workingRules: s.workingRules !== false,
    visualHints: s.visualHints !== false,
    injectDefaultMetadata: s.injectDefaultMetadata !== false,
    toolResultsInHistory: (s.toolResultsInHistory as string | undefined) ?? 'turn',
  }
}

export function createHandlers(deps: HandlerDeps) {
  /**
   * Starts something that makes the model answer a user message, and gives the result the way the caller asked: at once
   * ("accepted") or after the answer ("done", "error", "aborted"); an answer that takes longer than the wait is stopped.
   */
  async function answer(
    chatId: string,
    userMessageId: string,
    start: () => Promise<void>,
    options: { wait: boolean; timeoutSeconds: number }
  ): Promise<HandlerResult> {
    let stop = () => {}
    const reply = new Promise<ReplyDone>((resolve) => {
      stop = deps.onReplyDone((r) => {
        if (r.sessionId !== chatId || (r.userMessage && r.userMessage.id !== userMessageId)) return
        stop()
        resolve(r)
      })
    })
    const started = start()
    if (!options.wait) {
      // an answer that cannot even start (no model is set) is told at once; the rest comes later
      const early = await Promise.race([
        started.then(() => null).catch((err: unknown) => (err instanceof Error ? err.message : String(err))),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
      ])
      stop()
      if (early) return fail(500, 'generation_failed', early)
      void started.catch(() => undefined)
      return ok({ chatId, messageId: userMessageId, status: 'accepted' })
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      reply,
      started
        .then(() => new Promise<never>(() => {}))
        .catch((err: unknown) => {
          throw err
        }),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), options.timeoutSeconds * 1000)
      }),
    ]).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))
    clearTimeout(timer)
    stop()
    if (outcome === 'timeout') {
      await deps.abort(chatId).catch(() => undefined)
      return fail(504, 'timeout', 'The answer took longer than the wait and was stopped.')
    }
    if (outcome instanceof Error) return fail(500, 'generation_failed', outcome.message)
    const failed = outcome.status !== 'done' || !!outcome.message.error || !!outcome.message.errorCode
    return ok({
      chatId,
      messageId: userMessageId,
      status: outcome.status === 'aborted' ? 'aborted' : failed ? 'error' : 'done',
      reply: {
        id: outcome.message.id,
        text: answerText(outcome.message),
        ...(outcome.message.error ? { error: outcome.message.error } : {}),
        ...(outcome.message.model ? { model: outcome.message.model } : {}),
      },
    })
  }

  const waiting = (params: Record<string, unknown>) => ({
    wait: params.wait === true,
    timeoutSeconds: Number(params.timeoutSeconds ?? 120),
  })

  async function postMessage(params: Record<string, unknown>): Promise<HandlerResult> {
    const chatId = String(params.chatId)
    const messages = await deps.getMessages(chatId)
    if (!messages) return fail(404, 'chat_not_found', NO_CHAT)
    const generate = params.generate !== false
    if (generate && messages.some((m) => m.generating)) return fail(409, 'chat_busy', BUSY)
    const message = createMessage('user', String(params.text))
    message.api = {
      restricted: true,
      ...(typeof params.client === 'string' && params.client ? { client: params.client } : {}),
    }
    if (typeof params.copilot === 'string' && params.copilot) {
      const copilot = await deps.findCopilot(params.copilot)
      if (!copilot) return fail(404, 'copilot_not_found', `No copilot "${params.copilot}" (by id or name).`)
      message.copilotCall = deps.makeCopilotCall(copilot)
    }
    if (!generate) {
      await deps.submit(chatId, message, false)
      return ok({ chatId, messageId: message.id })
    }
    return answer(chatId, message.id, () => deps.submit(chatId, message, true), waiting(params))
  }

  /** The message of a chat that the API may change or answer again: one that came through the API (it runs restricted) */
  async function apiMessage(
    chatId: string,
    messageId: string
  ): Promise<{ messages: Message[]; message: Message } | HandlerResult> {
    const messages = await deps.getMessages(chatId)
    if (!messages) return fail(404, 'chat_not_found', NO_CHAT)
    const message = messages.find((m) => m.id === messageId)
    if (!message) return fail(404, 'message_not_found', 'No message with this id in that chat.')
    // the user message an answer belongs to
    const index = messages.indexOf(message)
    const user =
      message.role === 'user' ? message : [...messages.slice(0, index)].reverse().find((m) => m.role === 'user')
    if (!user?.api) {
      return fail(
        403,
        'not_api_message',
        'Only messages that were sent through the API, and their answers, can be changed or answered again.'
      )
    }
    if (messages.some((m) => m.generating)) return fail(409, 'chat_busy', BUSY)
    return { messages, message }
  }
  const isFailure = (x: unknown): x is HandlerResult => !!x && typeof x === 'object' && 'ok' in x

  return async function handle(op: LocalApiOp, params: Record<string, unknown>): Promise<HandlerResult> {
    switch (op) {
      case 'status': {
        const chats = (await deps.listChats()).filter((c) => !c.hidden && c.type !== 'picture')
        return ok({ app: 'rebox', version: deps.appVersion, chats: chats.length })
      }
      case 'chats.list': {
        const chats = (await deps.listChats()).filter((c) => !c.hidden && c.type !== 'picture')
        return ok(
          chats.slice(0, Number(params.limit ?? 100)).map((c) => ({ id: c.id, name: c.name, starred: !!c.starred }))
        )
      }
      case 'chats.create':
        return ok(
          await deps.createChat(typeof params.name === 'string' && params.name.trim() ? params.name.trim() : undefined)
        )
      case 'chats.chapter': {
        const chatId = String(params.chatId)
        const messages = await deps.getMessages(chatId)
        if (!messages) return fail(404, 'chat_not_found', NO_CHAT)
        if (messages.some((m) => m.generating)) return fail(409, 'chat_busy', BUSY)
        return ok({ chatId, chapter: await deps.startChapter(chatId) })
      }
      case 'chats.delete': {
        const chatId = String(params.chatId)
        if (!(await deps.getMessages(chatId))) return fail(404, 'chat_not_found', NO_CHAT)
        if (!(await deps.isApiChat(chatId))) {
          return fail(403, 'not_created_by_api', 'Only chats that were made through the API can be deleted through it.')
        }
        await deps.deleteChat(chatId)
        return ok({ deleted: chatId })
      }
      case 'messages.list': {
        const messages = await deps.getMessages(String(params.chatId))
        if (!messages) return fail(404, 'chat_not_found', NO_CHAT)
        const shown = messages.filter((m) => m.role !== 'system')
        return ok(shown.slice(-Number(params.limit ?? 50)).map(describeMessage))
      }
      case 'artifacts.list': {
        const list = await deps.getArtifacts(String(params.chatId))
        if (!list) return fail(404, 'chat_not_found', NO_CHAT)
        return ok(list.map((a) => ({ ...artifactSummary(a), versions: a.versions.length, createdAt: a.createdAt })))
      }
      case 'artifacts.get': {
        const list = await deps.getArtifacts(String(params.chatId))
        if (!list) return fail(404, 'chat_not_found', NO_CHAT)
        const found = list.find((a) => a.id === String(params.artifactId))
        if (!found) return fail(404, 'artifact_not_found', 'No such artifact in this chat.')
        const wanted =
          params.version === undefined
            ? currentVersion(found)
            : found.versions.find((v) => v.n === Number(params.version))
        if (!wanted) return fail(404, 'version_not_found', 'No such version (older ones are dropped past 20).')
        return ok({
          ...artifactSummary(found),
          version: wanted.n,
          content: wanted.content,
          versions: found.versions.map((v) => ({
            n: v.n,
            createdAt: v.createdAt,
            ...(v.note ? { note: v.note } : {}),
          })),
        })
      }
      case 'messages.post':
        return postMessage(params)
      case 'messages.edit': {
        const chatId = String(params.chatId)
        const found = await apiMessage(chatId, String(params.messageId))
        if (isFailure(found)) return found
        if (found.message.role !== 'user') return fail(400, 'not_editable', 'Only user messages can be edited.')
        await deps.editText(chatId, found.message, String(params.text))
        if (params.resend !== true) return ok({ chatId, messageId: found.message.id, edited: true })
        return answer(chatId, found.message.id, () => deps.resend(chatId, found.message.id), waiting(params))
      }
      case 'messages.regenerate': {
        const chatId = String(params.chatId)
        const found = await apiMessage(chatId, String(params.messageId))
        if (isFailure(found)) return found
        const { messages, message } = found
        if (message.role === 'user') {
          return answer(chatId, message.id, () => deps.resend(chatId, message.id), waiting(params))
        }
        if (message.role !== 'assistant')
          return fail(400, 'not_regenerable', 'Only a user message, or the answer to one, can be answered again.')
        const user = [...messages.slice(0, messages.indexOf(message))].reverse().find((m) => m.role === 'user')
        if (!user) return fail(400, 'not_regenerable', 'That answer has no question before it.')
        return answer(chatId, user.id, () => deps.regenerate(chatId, message), waiting(params))
      }
      case 'notes.add': {
        const note = await deps.addNote(String(params.text), typeof params.chat === 'string' ? params.chat : undefined)
        return note ? ok({ id: note.id, createdAt: note.createdAt }) : fail(400, 'bad_request', 'The note is empty.')
      }
      case 'notes.delete': {
        const result = await deps.deleteNote(String(params.noteId))
        if (result === 'not_found') return fail(404, 'note_not_found', 'No note with this id.')
        if (result === 'not_api')
          return fail(
            403,
            'not_created_by_api',
            'Only notes that were added through the API can be deleted through it.'
          )
        return ok({ deleted: String(params.noteId) })
      }
      case 'notes.list': {
        let notes = await deps.getNotes()
        if (typeof params.tag === 'string' && params.tag) {
          const tag = normalizeTag(params.tag)
          notes = notes.filter((n) => hasAllTags(n.text, [tag]))
        }
        notes = searchNotes(notes, typeof params.q === 'string' ? params.q : '')
        return ok(
          notes.slice(0, Number(params.limit ?? 20)).map((n) => ({
            id: n.id,
            text: n.text,
            createdAt: n.createdAt,
            ...(n.source ? { chat: n.source.sessionName } : {}),
          }))
        )
      }
      case 'settings.get':
        return ok(effectiveSettings(deps.getSettings()))
      case 'settings.set': {
        const cleaned = cleanApiSettings(params)
        if (!cleaned.ok) return fail(400, 'bad_request', cleaned.message)
        deps.setSettings(cleaned.patch)
        return ok(effectiveSettings(deps.getSettings()))
      }
      case 'tasks.list':
        return ok(
          (await deps.listTasks()).map((t) => ({
            id: t.id,
            name: t.name,
            enabled: t.enabled,
            schedule: t.schedule,
            chatId: t.chatId ?? null,
            nextRunAt: t.nextRunAt,
            ...(t.createdBy ? { createdBy: t.createdBy } : {}),
            ...(t.lastRun ? { lastRun: t.lastRun } : {}),
          }))
        )
      case 'tasks.run': {
        const id = String(params.taskId)
        const result = await deps.runTask(id)
        if (result === 'missing')
          return fail(404, 'task_not_found', 'No task with this id. List them with GET /v1/tasks.')
        if (result === 'busy')
          return fail(409, 'task_busy', 'Another task is running, or the chat of this task is in use. Try again later.')
        const task = (await deps.listTasks()).find((t) => t.id === id)
        return ok({ id, ...(task?.lastRun ? { lastRun: task.lastRun } : {}) })
      }
      case 'debug.lastRequest':
        return ok({ requests: deps.lastRequests(Number(params.count ?? 1)) })
    }
  }
}
