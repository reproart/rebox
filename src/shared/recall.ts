import type { ChatSearchHit } from './chat-history'
import type { NoteHit } from './notes'

/**
 * Recall: when the user's message points back ("а помнишь мы обсуждали…", "do you remember we discussed…"), Rebox
 * searches the user's other chats (and notes, when the model may search them) by the words of the message and puts
 * what it found into the per-request block of that message (see tail-context.ts), so a model that would not think of
 * calling the search tool still has it. It works only where the chat memory of other chats is on, and the message
 * carries a mark that shows what was found (and keeps it, so regenerating the answer uses the same text).
 */

/** Phrases that point back to an earlier conversation, in Russian and English; deliberately few, to be right when they fire */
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
]

/** Words of a message that say nothing to search for once the trigger is cut out */
const FILLER = new Set(
  'а и ну вот слушай скажи напомни мне мы ты это про что как же уже обсуждали говорили разбирали договаривались договорились решили выбирали писали смотрели помнишь помните советовал рекомендовал предлагал прошлый раз the and you we me that what how about tell remind please hey did do discussed talked decided agreed remember recommended suggested advised last time'.split(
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

/** What the message shows of a find: enough to see where it came from */
export interface RecallMarkHit {
  kind: 'chat' | 'note'
  title: string
  /** where in it: "#14", or the date of a note */
  ref?: string
}

export interface Recall {
  /** the section of the per-request block */
  text: string
  hits: RecallMarkHit[]
}

export const RECALL_CHAT_HITS = 5
export const RECALL_NOTE_HITS = 3
export const RECALL_PER_CHAT = 2
export const RECALL_SNIPPET_MAX = 350
export const RECALL_TEXT_MAX = 5000

const clip = (s: string) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > RECALL_SNIPPET_MAX ? `${flat.slice(0, RECALL_SNIPPET_MAX)}…` : flat
}

/** The section for the model, and the mark for the message; undefined when nothing was found */
export function formatRecall(chats: ChatSearchHit[], notes: NoteHit[]): Recall | undefined {
  if (chats.length === 0 && notes.length === 0) return undefined
  const lines: string[] = []
  const hits: RecallMarkHit[] = []
  // two finds of one chat at most, so that one long chat does not fill the place of the others
  const perChat = new Map<string, number>()
  const spread = chats.filter((h) => {
    const n = (perChat.get(h.chatId) ?? 0) + 1
    perChat.set(h.chatId, n)
    return n <= RECALL_PER_CHAT
  })
  for (const h of spread.slice(0, RECALL_CHAT_HITS)) {
    const where = [h.chapter ? `chapter ${h.chapter}` : '', `#${h.n}`, h.date ?? '', h.role].filter(Boolean).join(', ')
    lines.push(`- Chat "${h.chat}" (id: ${h.chatId}, ${where}): ${clip(h.snippet)}`)
    hits.push({ kind: 'chat', title: h.chat, ref: `#${h.n}` })
  }
  for (const n of notes.slice(0, RECALL_NOTE_HITS)) {
    lines.push(
      `- Note (id: ${n.id}${n.date ? `, ${n.date}` : ''}${n.chat ? `, from chat "${n.chat}"` : ''}): ${clip(n.snippet)}`
    )
    hits.push({ kind: 'note', title: n.chat ?? 'Note', ref: n.date || undefined })
  }
  const text = `## From the user's earlier conversations and notes
Found automatically for this message by its words: it may be incomplete or beside the point, so use only what fits, and say where it comes from. Read more with read_other_chat (the chat id and message numbers)${notes.length > 0 ? ' or read_note (the note id)' : ''}.
${lines.join('\n')}
This is shown to you only for this message and is not there next turn: state in your answer the facts you use from it.`
  return { text: text.slice(0, RECALL_TEXT_MAX), hits }
}
