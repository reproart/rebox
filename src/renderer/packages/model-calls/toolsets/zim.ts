import type { SessionZimBook } from '@shared/zim'
import { tool } from 'ai'
import { z } from 'zod'
import { readZim, searchZim } from '@/packages/zim'

export type { SessionZimBook }

/**
 * Tools over the ZIM books selected for a session (offline Wikipedia, MedlinePlus…): search with
 * the book's own full-text index (by words, not meaning), then read an article by sections.
 */
export function getZimToolSet(files: string[], books: SessionZimBook[]) {
  const ids = books.map((b) => b.id)
  const list = books
    .map((b) => `${b.title} (${b.id}${b.language ? `, ${b.language}` : ''}${b.date ? `, snapshot ${b.date}` : ''})`)
    .join('; ')
  const description = `

Offline reference libraries are attached: ${list}. To answer from them, call zim_search, then zim_read for the articles that fit. The search matches WORDS, not meaning: use 1–4 keywords in the library's language (for an English library search in English even when the user writes in another language), and try synonyms or the article's likely title if nothing fits. Mention which article the answer comes from. An article lists its pictures where they are, as [picture: caption | rebox-zim://…]; when one explains what you describe (a diagram, a map, an anatomy plate, a device), you may show it in your answer with ![caption](rebox-zim://…) on a line of its own, using the address exactly as listed. A library is a snapshot: events after its snapshot date are not in it.`

  const tools = {
    zim_search: tool({
      description:
        'Search the attached offline libraries (ZIM). Returns articles with book id, path, title and a text snippet. Keyword search: short queries in the library language work best.',
      inputSchema: z.object({
        query: z.string().describe('Keywords in the library language'),
        book: z.string().optional().describe('Limit to one book id; default: all attached books'),
      }),
      execute: async ({ query, book }: { query: string; book?: string }) => {
        const res = await searchZim(files, book ? [book] : ids, query)
        if ('error' in res) return { error: res.error }
        if (res.results.length === 0) {
          return { results: [], note: 'Nothing found. Try other keywords, synonyms, or the language of the library.' }
        }
        return res
      },
    }),
    zim_read: tool({
      description:
        'Read an article from an attached offline library. Pass `query` to get the sections that match it (long articles are cut into sections), or `section` with a heading from the outline. The answer starts with the article outline.',
      inputSchema: z.object({
        book: z.string().describe('Book id from zim_search'),
        path: z.string().describe('Article path from zim_search'),
        query: z.string().optional().describe('What you are looking for in the article'),
        section: z.string().optional().describe('A section heading to read'),
      }),
      execute: async (input: { book: string; path: string; query?: string; section?: string }) => {
        const res = await readZim(files, input)
        return 'error' in res ? { error: res.error } : res.text
      },
    }),
  }
  return { description, tools }
}
