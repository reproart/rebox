import type { ChatSearchHit, HistorySearchHit } from './chat-history'
import type { NoteHit } from './notes'
import type { Message } from './types'
import { getMessageText } from './utils/message'

/**
 * Recall: when the user's message points back ("а помнишь мы обсуждали…", "do you remember we discussed…"), Rebox
 * searches by the words of the message what the model cannot see: the part of this chat that is outside its context
 * (compacted, cut off, other chapters), and, where the model may use them, the user's other chats and notes. What it
 * finds goes into the per-request block of that message (see tail-context.ts), so a model that would not think of
 * calling the search tool still has it. The message carries a mark that shows what was found, and keeps the finds (not
 * the text built from them), so regenerating the answer gives the same result, while the text is built anew from what the
 * settings allow at that moment.
 */

/**
 * Phrases that point back to an earlier conversation; deliberately few, to be right when they fire. Russian and English,
 * then "do you remember" and "we discussed / decided" in the other languages of the app that part words by spaces.
 * Chinese, Japanese, Korean and Arabic are left out: the search by words would find little there.
 */
const TRIGGERS: RegExp[] = [
  /(?<![\p{L}\p{N}])помни(?:шь|те)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])мы\s+(?:же\s+|уже\s+)?(?:обсуждали|говорили|разбирали|договаривались|договорились|решили|выбирали|писали|смотрели)/iu,
  /(?<![\p{L}\p{N}])что\s+мы\s+(?:решили|выбрали|обсуждали|говорили)/iu,
  /(?<![\p{L}\p{N}])как\s+мы\s+(?:решили|договорились|делали)/iu,
  /(?<![\p{L}\p{N}])в\s+прошлый\s+раз/iu,
  /(?<![\p{L}\p{N}])в\s+(?:прошлом|другом|предыдущем)\s+(?:чате|разговоре|диалоге)/iu,
  /(?<![\p{L}\p{N}])ты\s+(?:же\s+)?(?:советовал|рекомендовал|предлагал)/iu,
  /(?<![\p{L}\p{N}])do\s+you\s+remember/iu,
  /(?<![\p{L}\p{N}])remember\s+when/iu,
  /(?<![\p{L}\p{N}])we\s+(?:discussed|talked\s+about|decided|agreed|went\s+over)/iu,
  /(?<![\p{L}\p{N}])what\s+did\s+we\s+(?:decide|agree|discuss)/iu,
  /(?<![\p{L}\p{N}])last\s+time/iu,
  /(?<![\p{L}\p{N}])in\s+(?:another|a\s+previous|the\s+other|an\s+earlier)\s+(?:chat|conversation)/iu,
  /(?<![\p{L}\p{N}])you\s+(?:recommended|suggested|advised)/iu,
  // German
  /(?<!\p{L})(?:erinnerst\s+du\s+dich|erinnern\s+Sie\s+sich)(?!\p{L})/iu,
  /(?<!\p{L})(?:wir\s+haben|haben\s+wir|hatten\s+wir|wir\s+hatten)(?=.*\s(?:besprochen|entschieden|vereinbart)(?!\p{L}))/iu,
  // French
  /(?<!\p{L})(?:tu\s+te\s+souviens|te\s+souviens-tu|vous\s+(?:vous\s+)?souvenez(?:-vous)?)(?!\p{L})/iu,
  /(?<!\p{L})(?:on|nous)\s+(?:a|avait|avons|avions)\s+(?:discuté|décidé|parlé|convenu)(?!\p{L})/iu,
  // Spanish
  /(?<!\p{L})(?:te\s+acuerdas|recuerdas)(?!\p{L})/iu,
  /(?<!\p{L})(?:hemos|habíamos)\s+(?:hablado|decidido|acordado|discutido)(?!\p{L})/iu,
  // Italian
  /(?<!\p{L})(?:ti\s+ricordi|si\s+ricorda)(?!\p{L})/iu,
  /(?<!\p{L})(?:abbiamo|avevamo)\s+(?:discusso|deciso|parlato|concordato)(?!\p{L})/iu,
  // Portuguese
  /(?<!\p{L})(?:lembras-te|te\s+lembras|(?:você\s+)?se\s+lembra)(?!\p{L})/iu,
  /(?<!\p{L})(?:tínhamos|temos)\s+(?:discutido|decidido|falado|combinado)(?!\p{L})/iu,
  // Swedish, Norwegian
  /(?<!\p{L})(?:minns|kommer)\s+du\s+(?:ihåg|att|när|vad)(?!\p{L})/iu,
  /(?<!\p{L})husker\s+du(?!\p{L})/iu,
]

/** Words of a message that say nothing to search for once the trigger is cut out */
const FILLER = new Set(
  'а и ну вот слушай скажи напомни мне мы ты это про что как же уже обсуждали говорили разбирали договаривались договорились решили выбирали писали смотрели помнишь помните советовал рекомендовал предлагал прошлый раз the and you we me that what how about tell remind please hey did do discussed talked decided agreed remember recommended suggested advised last time wir haben hatten besprochen entschieden vereinbart dass was über on nous avait avons discuté décidé parlé que quoi sur de la le les hemos habíamos hablado decidido sobre el cuando qué abbiamo avevamo discusso deciso parlato che del della tínhamos discutido falado quando att vad när om vi har at hva når'.split(
    ' '
  )
)

export const RECALL_QUERY_MAX = 300

/**
 * What to search for when the message points back, or null when it does not (or says nothing besides the pointer, so
 * there is nothing to look for). The pointing phrase itself is cut out: it is in every such message.
 */
export function recallQuery(text: string): string | null {
  const trigger = TRIGGERS.find((re) => re.test(text))
  if (!trigger) return null
  const words = text
    .replace(trigger, ' ')
    .split(/[^\p{L}\p{N}#_-]+/u)
    .filter((w) => w.length > 0 && !FILLER.has(w.toLowerCase()))
  if (!words.some((w) => w.length >= 3)) return null
  return words.join(' ').slice(0, RECALL_QUERY_MAX)
}

/** One find, with what is needed to show it to the model and to the user */
export type RecallHit =
  | {
      kind: 'chat'
      chat: string
      chatId: string
      chapter?: number
      n: number
      role: string
      date?: string
      snippet: string
    }
  /** this chat, outside the model's context */
  | { kind: 'this'; chapter?: number; n: number; role: string; snippet: string }
  | { kind: 'note'; id: string; date: string; chat?: string; snippet: string }

export interface Recall {
  hits: RecallHit[]
}

/** What the settings let recall use now */
export interface RecallAccess {
  /** the other chats (the memory of all chats) */
  chats: boolean
  /** the part of this chat outside the context (any memory but off) */
  thisChat: boolean
  /** the notes: with the memory of all chats, and when the model may search them */
  notes: boolean
}

export function recallAccess(scope: 'off' | 'chat' | 'all', notesForModel: boolean): RecallAccess {
  return { chats: scope === 'all', thisChat: scope !== 'off', notes: scope === 'all' && notesForModel }
}

export const RECALL_CHAT_HITS = 5
export const RECALL_NOTE_HITS = 3
export const RECALL_THIS_HITS = 3
export const RECALL_PER_CHAT = 2
export const RECALL_SNIPPET_MAX = 350
export const RECALL_TEXT_MAX = 5000

/** The finds to keep: at most two of one other chat, so that one long chat does not fill the place of the others */
export function pickHits(found: {
  this?: HistorySearchHit[]
  chats?: ChatSearchHit[]
  notes?: NoteHit[]
}): RecallHit[] {
  const hits: RecallHit[] = []
  for (const h of (found.this ?? []).slice(0, RECALL_THIS_HITS)) {
    hits.push({ kind: 'this', ...(h.chapter ? { chapter: h.chapter } : {}), n: h.n, role: h.role, snippet: h.snippet })
  }
  const perChat = new Map<string, number>()
  let chats = 0
  for (const h of found.chats ?? []) {
    const count = (perChat.get(h.chatId) ?? 0) + 1
    perChat.set(h.chatId, count)
    if (count > RECALL_PER_CHAT || chats >= RECALL_CHAT_HITS) continue
    chats++
    hits.push({
      kind: 'chat',
      chat: h.chat,
      chatId: h.chatId,
      ...(h.chapter ? { chapter: h.chapter } : {}),
      n: h.n,
      role: h.role,
      ...(h.date ? { date: h.date } : {}),
      snippet: h.snippet,
    })
  }
  for (const n of (found.notes ?? []).slice(0, RECALL_NOTE_HITS)) {
    hits.push({ kind: 'note', id: n.id, date: n.date, ...(n.chat ? { chat: n.chat } : {}), snippet: n.snippet })
  }
  return hits
}

const clip = (s: string) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > RECALL_SNIPPET_MAX ? `${flat.slice(0, RECALL_SNIPPET_MAX)}…` : flat
}

/** The hits that the settings allow now */
export function allowedHits(hits: RecallHit[], access: RecallAccess): RecallHit[] {
  return hits.filter((h) => (h.kind === 'chat' ? access.chats : h.kind === 'this' ? access.thisChat : access.notes))
}

const LINE_LABEL = (h: RecallHit): string => {
  if (h.kind === 'this') {
    return `- This chat (${[h.chapter ? `chapter ${h.chapter}` : '', `#${h.n}`, h.role].filter(Boolean).join(', ')}): ${clip(h.snippet)}`
  }
  if (h.kind === 'chat') {
    const where = [h.chapter ? `chapter ${h.chapter}` : '', `#${h.n}`, h.date ?? '', h.role].filter(Boolean).join(', ')
    return `- Chat "${h.chat}" (id: ${h.chatId}, ${where}): ${clip(h.snippet)}`
  }
  return `- Note (id: ${h.id}${h.date ? `, ${h.date}` : ''}${h.chat ? `, from chat "${h.chat}"` : ''}): ${clip(h.snippet)}`
}

const FOOTER =
  'This is shown to you only for this message and is not there next turn: state in your answer the facts you use from it.'

/**
 * The section for the model, built from the hits the settings allow now; undefined when there are none. A long text
 * loses its last lines, never the closing sentence, which is the one the next turn depends on.
 */
export function formatRecall(hits: RecallHit[], access: RecallAccess): string | undefined {
  const usable = allowedHits(hits, access)
  if (usable.length === 0) return undefined
  const tools = [
    usable.some((h) => h.kind === 'this') ? 'read_chat_history (this chat, by message number and chapter)' : '',
    usable.some((h) => h.kind === 'chat') ? 'read_other_chat (the chat id and message numbers)' : '',
    usable.some((h) => h.kind === 'note') ? 'read_note (the note id)' : '',
  ].filter(Boolean)
  const head = `## From the user's earlier conversations and notes
Found automatically for this message by its wording, not verified: it may be incomplete or beside the point, and what an assistant said then is not established truth. Use only what fits, say where it comes from, and check before you rely on it. Read more with ${tools.join(', ')}.`
  const lines = usable.map(LINE_LABEL)
  const room = RECALL_TEXT_MAX - head.length - FOOTER.length - 4
  const kept: string[] = []
  let used = 0
  for (const line of lines) {
    if (used + line.length + 1 > room) break
    kept.push(line)
    used += line.length + 1
  }
  return `${head}\n${kept.join('\n')}\n${FOOTER}`
}

/** What the message shows of the finds: where each came from */
export interface RecallMarkHit {
  kind: 'chat' | 'this' | 'note'
  title: string
  /** where in it: "#14", or the date of a note */
  ref?: string
}

export function recallMark(hits: RecallHit[]): RecallMarkHit[] {
  return hits.map((h): RecallMarkHit => {
    if (h.kind === 'this')
      return {
        kind: 'this',
        title: '',
        ref: [h.chapter ? `ch. ${h.chapter}` : '', `#${h.n}`].filter(Boolean).join(' '),
      }
    if (h.kind === 'chat') return { kind: 'chat', title: h.chat, ref: `#${h.n}` }
    return { kind: 'note', title: h.chat ?? '', ref: h.date || undefined }
  })
}

/**
 * A user message saved after an edit: what was found for its old words is dropped when the text changed, and is
 * searched for again when the answer is made (the finds belong to the words).
 */
export function withoutStaleRecall<M extends Message>(before: M | undefined, updated: M): M {
  if (updated.role !== 'user' || !updated.recall || !before) return updated
  return getMessageText(before) === getMessageText(updated) ? updated : { ...updated, recall: undefined }
}
