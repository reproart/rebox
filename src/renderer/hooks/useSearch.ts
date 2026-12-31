import { hasTagsBeginning, parseQuery } from '@shared/search'
import { displayName, extractTags } from '@shared/tags'
import { nameForTags, TELEGRAM_TAG } from '@shared/telegram-tag'
import type { SessionMetaRecord } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { notesFolder } from '@/packages/notes-folder'
import {
  chatItems,
  type FoundItem,
  findByWords,
  foundFile,
  foundNear,
  loadChats,
  mergeFound,
  noteItems,
  plainFound,
  RESULTS_SHOWN,
  releaseSearchData,
  type SearchItem,
} from '@/packages/search'
import { searchByMeaning } from '@/packages/search/meaning'
import platform from '@/platform'
import { useAllSessionMeta } from '@/stores/chatStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useNotes } from './useNotes'

export type SearchScope = 'chat' | 'all' | 'fragments'

export interface SearchResult {
  /** what was typed when this was found */
  input: string
  scope: SearchScope
  words: string
  rows: FoundItem[]
  total: number
  running: boolean
  /** the search by meaning has no model */
  noModel: boolean
}

const RECENT_SHOWN = 12
/** After the last letter: the words are cheap to look for, the meaning is worth a pause in the typing */
const WORDS_AFTER = 100
const MEANING_AFTER = 350
const REDRAW_EVERY = 300

const EMPTY: SearchResult = {
  input: '',
  scope: 'all',
  words: '',
  rows: [],
  total: 0,
  running: false,
  noModel: false,
}

/** What the search window shows for what is typed in it; `modelNonce` changes when the model was installed */
export function useSearch(options: {
  open: boolean
  input: string
  scope: SearchScope
  chatId?: string
  modelNonce: number
}): SearchResult {
  const { open, input, scope, chatId, modelNonce } = options
  const metas = useAllSessionMeta(open)
  const { notes } = useNotes()
  const byActivity = useSettingsStore((s) => s.chatListSort !== 'manual')
  const folder = useSettingsStore((s) => (platform.type === 'desktop' ? s.notesFolder?.trim() : ''))
  const { data: files } = useQuery({
    queryKey: ['home-notes-folder', folder, undefined],
    enabled: open && !!folder,
    queryFn: () => notesFolder.list('', []).catch(() => null),
    placeholderData: (before) => before,
  })
  const [result, setResult] = useState<SearchResult>(EMPTY)

  const known = useMemo(
    () => [
      ...new Set([
        TELEGRAM_TAG,
        ...(metas ?? []).flatMap((m) => extractTags(nameForTags(m))),
        ...notes.flatMap((n) => extractTags(n.text)),
        ...(files?.tags ?? []).map((x) => x.tag),
      ]),
    ],
    [metas, notes, files]
  )

  // what changes while the window is open (a chat being answered) is taken at the next letter typed
  const data = useRef({ metas, notes, files, byActivity, known })
  data.current = { metas, notes, files, byActivity, known }

  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) releaseSearchData()
    wasOpen.current = open
  }, [open])

  // biome-ignore lint/correctness/useExhaustiveDependencies: modelNonce asks for the same search again
  useEffect(() => {
    const { metas: all, notes, files, byActivity, known } = data.current
    if (!open || !all) return
    let stale = false
    const isStale = () => stale
    const { words, tags } = parseQuery(input, (start) => known.some((t) => t.startsWith(start)))
    const at = (m: SessionMetaRecord) => (byActivity ? m.sortOrder : m.createdAt || m.sortOrder)
    const metas = scope === 'fragments' ? [] : scope === 'chat' ? all.filter((m) => m.id === chatId) : all
    const fragments = scope === 'chat' ? [] : noteItems(notes, tags)
    const publish = (rows: FoundItem[], total: number, running: boolean, noModel = false) =>
      setResult({ input, scope, words, rows: rows.slice(0, RESULTS_SHOWN), total, running, noModel })

    const run = async () => {
      const onlyMessages = scope === 'chat'
      const telegram = tags.includes(TELEGRAM_TAG)
      if (!words && (telegram || (onlyMessages && tags.length > 0))) {
        // "#telegram" alone: what came from there and went there
        await loadChats(metas, { stale: isStale, onPart: () => undefined })
        if (stale) return
        const items = [...chatItems(metas, tags, at, true), ...fragments].sort((a, b) => b.at - a.at)
        publish(items.slice(0, RESULTS_SHOWN).map(plainFound), items.length, false)
        return
      }
      if (!words) {
        const recent: SearchItem[] = [
          ...chatItems(metas, tags, at).filter((x) => x.nameOnly && x.id !== chatId),
          ...fragments,
          ...(scope === 'chat' ? [] : (files?.notes ?? []))
            .filter((f) => tags.length === 0 || hasTagsBeginning(f.tags.map((x) => `#${x}`).join(' '), tags))
            .map((f) => ({
              key: `file:${f.id}`,
              kind: 'file' as const,
              id: f.id,
              title: displayName(f.name),
              text: f.preview,
              at: f.mtimeMs,
            })),
        ].sort((a, b) => b.at - a.at)
        const rows = onlyMessages ? [] : recent.slice(0, tags.length > 0 ? RESULTS_SHOWN : RECENT_SHOWN)
        publish(
          rows.map((x) => ({ ...plainFound(x), line: [] })),
          tags.length > 0 ? recent.length : 0,
          false
        )
        return
      }

      let later: FoundItem[] = []
      let items: SearchItem[] = []
      let matched = new Set<string>()
      let found: FoundItem[] = []
      const show = (running: boolean, noModel = false) =>
        publish(mergeFound(found, later), matched.size + later.length, running, noModel)
      const rank = () => {
        items = [...chatItems(metas, tags, at, onlyMessages), ...fragments]
        const byWords = findByWords(items, words, onlyMessages ? RESULTS_SHOWN : undefined)
        found = byWords.found
        matched = byWords.matched
        show(true)
      }
      let drawn = 0
      await loadChats(metas, {
        stale: isStale,
        onPart: () => {
          if (stale || Date.now() - drawn < REDRAW_EVERY) return
          drawn = Date.now()
          rank()
        },
      })
      if (stale) return
      rank()

      if (platform.type !== 'desktop') return show(false)
      await new Promise((resolve) => setTimeout(resolve, MEANING_AFTER))
      if (stale) return
      if (folder && scope !== 'chat') {
        // a folder that is gone is told about on the notes page
        const hits = await notesFolder.search(words, tags, 10).catch(() => null)
        if (stale) return
        later = (hits?.results ?? []).map((hit) => foundFile(hit, words))
        show(true)
      }
      const near = await searchByMeaning(
        words,
        items.filter((x) => !x.nameOnly && !matched.has(x.key)),
        { stale: isStale, alone: found.length === 0 && later.length === 0 }
      )
      if (stale) return
      later = [...later, ...(near ?? []).map((hit) => foundNear(hit.item, hit.passage, hit.similarity))]
      show(false, near === null)
    }

    const timer = setTimeout(
      () =>
        run().catch((e) => {
          console.error('search failed', e)
          if (!stale) setResult((prev) => ({ ...prev, input, scope, words, running: false }))
        }),
      words ? WORDS_AFTER : 0
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [
    open,
    input,
    scope,
    chatId,
    folder,
    modelNonce,
    !metas,
    !files,
    input.trim() ? 0 : metas,
    input.trim() ? 0 : notes,
  ])

  return result
}
