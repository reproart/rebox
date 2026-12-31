import { fragmentKind } from '@shared/fragments'
import { noteTime, noteTitle } from '@shared/home'
import type { Note } from '@shared/notes'
import type { FolderNoteFound } from '@shared/notes-folder'
import { hasTagsBeginning, lineAround, markedParts, plainLine, rankTexts, type TextPart } from '@shared/search'
import { displayName } from '@shared/tags'
import { isTelegramMessage, nameForTags, TELEGRAM_TAG } from '@shared/telegram-tag'
import type { Message, Session, SessionMetaRecord } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import storage from '@/storage'
import { StorageKeyGenerator } from '@/storage/StoreStorage'
import { onChatChanged } from '@/stores/chatChangeEvents'
import { migrateSession } from '@/utils/session-utils'

/**
 * The search window's data: the messages of all the chats, read once when the window is first used and kept while it is
 * in use, so that every letter typed can be answered at once; and the putting together of what was found by words, by
 * meaning and in the notes folder into one list.
 */

export interface SearchItem {
  key: string
  kind: 'chat' | 'message' | 'note' | 'prompt' | 'file'
  /** the chat, the fragment or the file */
  id: string
  messageId?: string
  title: string
  /** what is searched */
  text: string
  /** the text is the name itself (a chat found by its name): there is no line to show under it */
  nameOnly?: boolean
  at: number
}

export interface FoundItem extends SearchItem {
  titleParts: TextPart[]
  line: TextPart[]
  /** found by meaning only: none of the words is in it */
  near?: boolean
  /** other messages of the same chat that were found too and are not in the list */
  more?: number
  score: number
}

interface ChatMessages {
  messages: { id: string; text: string; at: number; telegram: boolean }[]
}

const LOAD_AT_ONCE = 30
/** Messages of one chat in the list, or a long talk about one thing would push everything else out */
const PER_CHAT = 3
export const RESULTS_SHOWN = 60
/** What was found by its name is what was meant more often than one of many messages */
const NAME_BONUS = 0.25

const chats = new Map<string, ChatMessages>()
onChatChanged((id) => chats.delete(id))
let forget: ReturnType<typeof setTimeout> | undefined

/** The window was closed: the texts are let go when it is not opened again soon */
export function releaseSearchData(after = 5 * 60 * 1000) {
  clearTimeout(forget)
  forget = setTimeout(() => chats.clear(), after)
}

/** What the reader sees of a message: its text, not the work of the tools or the reasoning */
export const visibleText = (message: Message) => getMessageText(message, false, false)

const isSearched = (m: Message) => m.role !== 'system' && !m.isSummary

function messagesOf(stored: Session): ChatMessages {
  const session = migrateSession(stored)
  const out: ChatMessages['messages'] = []
  // the earlier chapters too
  for (const list of [...(session.threads ?? []).map((t) => t.messages), session.messages]) {
    list.forEach((m, i) => {
      if (!isSearched(m)) return
      const text = visibleText(m)
      if (text.trim()) out.push({ id: m.id, text, at: m.timestamp ?? 0, telegram: isTelegramMessage(m, list[i - 1]) })
    })
  }
  return { messages: out }
}

/** Reads the chats that are not read yet, the newest first, and calls `onPart` as it goes */
export async function loadChats(
  metas: SessionMetaRecord[],
  options: { stale: () => boolean; onPart: () => void }
): Promise<void> {
  clearTimeout(forget)
  const todo = metas.filter((m) => !chats.has(m.id)).sort((a, b) => b.sortOrder - a.sortOrder)
  for (let i = 0; i < todo.length && !options.stale(); i += LOAD_AT_ONCE) {
    await Promise.all(
      todo.slice(i, i + LOAD_AT_ONCE).map(async ({ id }) => {
        const session = await storage.getItem<Session | null>(StorageKeyGenerator.session(id), null)
        chats.set(id, session ? messagesOf(session) : { messages: [] })
      })
    )
    options.onPart()
    // the window is drawn before the next part is read
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/** The messages (and the names) of the chats that were read, as things to search; `at`: when a chat was last used */
export function chatItems(
  metas: SessionMetaRecord[],
  tags: string[],
  at: (meta: SessionMetaRecord) => number,
  onlyMessages = false
): SearchItem[] {
  // "#telegram" is a tag of messages, the others are tags of chats
  const telegram = tags.includes(TELEGRAM_TAG)
  const ofChat = tags.filter((t) => t !== TELEGRAM_TAG)
  const out: SearchItem[] = []
  for (const meta of metas) {
    if (!hasTagsBeginning(nameForTags(meta), ofChat)) continue
    const title = displayName(meta.name)
    if (!onlyMessages && !telegram) {
      out.push({
        key: `chat:${meta.id}`,
        kind: 'chat',
        id: meta.id,
        title,
        text: title,
        nameOnly: true,
        at: at(meta),
      })
    }
    for (const m of chats.get(meta.id)?.messages ?? []) {
      if (telegram && !m.telegram) continue
      out.push({
        key: `message:${meta.id}:${m.id}`,
        kind: 'message',
        id: meta.id,
        messageId: m.id,
        title,
        text: m.text,
        at: m.at || at(meta),
      })
    }
  }
  return out
}

const shown = (item: SearchItem, words: string, score: number): FoundItem => ({
  ...item,
  titleParts: markedParts(item.title, words),
  line: item.nameOnly ? [] : markedParts(lineAround(item.text, words), words),
  score,
})

/** A thing listed without words to look for: what is recent, what has a tag */
export const plainFound = (item: SearchItem): FoundItem => ({
  ...item,
  titleParts: [{ text: item.title, hit: false }],
  line: item.nameOnly ? [] : [{ text: lineAround(item.text, ''), hit: false }],
  score: 0,
})

export interface FoundByWords {
  found: FoundItem[]
  /** everything that has the words, also what is not in the list */
  matched: Set<string>
}

/** What has the words, best first. `perChat`: how many messages of one chat may stand in the list. */
export function findByWords(items: SearchItem[], words: string, perChat = PER_CHAT, now = Date.now()): FoundByWords {
  const ranked = rankTexts(
    items.map((i) => i.text),
    words,
    (i) => items[i].at,
    now,
    (i) => (items[i].nameOnly ? NAME_BONUS : 0)
  )
  const counts = new Map<string, number>()
  const list = ranked.filter(({ index }) => {
    const item = items[index]
    if (item.kind !== 'message') return true
    const n = (counts.get(item.id) ?? 0) + 1
    counts.set(item.id, n)
    return n <= perChat
  })
  // the last message of a chat in the list says how many are not
  const last = new Map<string, number>()
  list.forEach(({ index }, i) => items[index].kind === 'message' && last.set(items[index].id, i))
  const found = list.slice(0, RESULTS_SHOWN).map(({ index, score }, i) => {
    const item = shown(items[index], words, score)
    const more = (counts.get(item.id) ?? 0) - perChat
    return more > 0 && item.kind === 'message' && last.get(item.id) === i ? { ...item, more } : item
  })
  return { found, matched: new Set(ranked.map((r) => items[r.index].key)) }
}

/** The app's own fragments as things to search */
export function noteItems(notes: Note[], tags: string[]): SearchItem[] {
  return notes
    .filter((n) => hasTagsBeginning(n.text, tags))
    .map((n) => {
      const kind = fragmentKind(n.text) === 'prompt' ? 'prompt' : 'note'
      return { key: `note:${n.id}`, kind, id: n.id, title: noteTitle(n.text), text: n.text, at: noteTime(n) } as const
    })
}

/** How close two texts are by the model (0.35 is "about the same thing", 0.8 is nearly the same words), as a score */
const nearScore = (similarity: number) => 0.8 * Math.min(1, Math.max(0, (similarity - 0.35) / 0.45))

export const foundNear = (item: SearchItem, passage: string, similarity: number): FoundItem => ({
  ...item,
  titleParts: [{ text: item.title, hit: false }],
  line: [{ text: plainLine(passage.slice(0, 400)), hit: false }],
  near: true,
  score: nearScore(similarity),
})

/** A note of the folder, found by the main process (its own index, by words and by meaning) */
export function foundFile(hit: FolderNoteFound, words: string): FoundItem {
  const item: SearchItem = {
    key: `file:${hit.note.id}`,
    kind: 'file',
    id: hit.note.id,
    title: displayName(hit.note.name),
    text: hit.snippet,
    at: hit.note.mtimeMs,
  }
  const [match] = rankTexts([`${hit.note.name}\n${hit.snippet}`], words, () => 0, 0)
  if (!match && hit.matchedBy === 'meaning') return foundNear(item, hit.snippet, hit.relevance ?? 0.35)
  return shown(item, words, match?.score ?? 0.4)
}

/**
 * One list, best first. What is in it already keeps its order: things found later (files, matches by meaning) are put
 * among them, so that the list does not jump under the pointer more than it must.
 */
export function mergeFound(list: FoundItem[], later: FoundItem[]): FoundItem[] {
  const known = new Set(list.map((x) => x.key))
  const out = [...list]
  for (const item of later.filter((x) => !known.has(x.key)).sort((a, b) => b.score - a.score)) {
    let at = out.length
    while (at > 0 && out[at - 1].score < item.score) at--
    out.splice(at, 0, item)
  }
  return out
}
