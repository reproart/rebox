import { tool } from 'ai'
import { z } from 'zod'
import { books } from '@/packages/books'

/**
 * A book the user attached to a chat (an EPUB, see src/main/books): the model does not get its text, it gets tools to look
 * in it: the chapters, a search by meaning and by words, and reading a chapter or a part of it. What it reads goes to the
 * model provider like any message.
 */

/** The book of a chat: where its file is, and what to call it */
export interface AttachedBook {
  path: string
  title: string
  author: string
}

export const BOOK_TOOLS = ['book_contents', 'search_book', 'read_book']

/** At most this many entries of the contents are given to the model; a longer contents is given to level 2 */
const CONTENTS_MAX = 300

async function openBook(book: AttachedBook) {
  try {
    return await books.open(book.path)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      /ENOENT|no such file/i.test(message)
        ? `The book file is not found any more: ${book.path}. Tell the user to put it back or to attach the book again.`
        : message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    )
  }
}

export function getBookToolSet(book: AttachedBook) {
  const name = book.author ? `"${book.title}" by ${book.author}` : `"${book.title}"`
  const description = `

## The attached book
The user attached the book ${name}. Its text is not in your context: look in it with book_contents (the chapters), search_book (the passages that answer a question, found by meaning and by words) and read_book (a chapter or a part of it in full). Answer from what you find, say which chapter it is from (number and title) and quote briefly; when the book has nothing on the question, say so, and do not answer from memory as if the book said it. What you read is the user's own copy of the book: use it for the question at hand.`

  return {
    description,
    tools: {
      book_contents: tool({
        description:
          'The contents of the attached book: its chapters, numbered from 1, with their titles and length in characters.',
        inputSchema: z.object({}),
        execute: async () => {
          const opened = await openBook(book)
          const { info } = opened
          const toc = info.toc.length > CONTENTS_MAX ? info.toc.filter((e) => e.level <= 2) : info.toc
          return {
            title: info.title,
            author: info.author,
            chapters: info.chapters.map((c) => ({ chapter: c.index + 1, title: c.title, characters: c.chars })),
            contents: toc
              .slice(0, CONTENTS_MAX)
              .map((e) => ({ level: e.level, title: e.title, chapter: e.chapter + 1 })),
          }
        },
      }),
      search_book: tool({
        description:
          'Search the attached book for the passages that answer a question or mention a subject. Finds by meaning and by words. Returns passages with the chapter number and title; then read around one with read_book.',
        inputSchema: z.object({
          query: z.string().describe('A question or a few key words, in the language of the book or of the question'),
          limit: z.number().int().min(1).max(12).optional().describe('Most passages to return, default 6'),
        }),
        execute: async ({ query, limit }: { query: string; limit?: number }) => {
          const opened = await openBook(book)
          const { passages, mode } = await books.find(opened.id, query, limit ?? 6)
          if (passages.length === 0) {
            return {
              passages: [],
              note: 'Nothing found. Try other words, a shorter query, or read the chapters from the contents.',
            }
          }
          return {
            passages: passages.map((p) => ({
              chapter: p.chapter + 1,
              chapterTitle: p.chapterTitle,
              text: p.text,
              ...(p.relevance !== null ? { relevance: Math.round(p.relevance * 100) / 100 } : {}),
            })),
            ...(mode === 'words'
              ? {
                  note: 'Matched by words only (the embedding model is not installed), so a different wording may be missed.',
                }
              : {}),
          }
        },
      }),
      read_book: tool({
        description:
          'Read a chapter of the attached book in full, by its number from book_contents or search_book. A long chapter comes in parts: continue with offset (the nextOffset of the previous part).',
        inputSchema: z.object({
          chapter: z.number().int().min(1).describe('The chapter number, from 1'),
          offset: z.number().int().min(0).optional().describe('Character to start from, default 0'),
          limit: z.number().int().min(500).max(20000).optional().describe('Most characters to return, default 6000'),
        }),
        execute: async ({ chapter, offset, limit }: { chapter: number; offset?: number; limit?: number }) => {
          const opened = await openBook(book)
          if (chapter > opened.info.chapters.length) {
            return `The book has chapters 1–${opened.info.chapters.length}.`
          }
          const part = await books.text(opened.id, chapter - 1, offset ?? 0, limit ?? 6000)
          return {
            chapter,
            title: part.title,
            text: part.text,
            offset: part.offset,
            totalCharacters: part.total,
            ...(part.nextOffset !== undefined ? { nextOffset: part.nextOffset } : {}),
          }
        },
      }),
    },
  }
}
