import type { KnowledgeBase, MessagePicture, Toast } from '@shared/types'
import { clampNarrowWidth, NARROW_WIDTH_DEFAULT } from '@shared/narrow-width'
import type { SessionZimBook } from '@shared/zim'
import type { RefObject } from 'react'
import type { VirtuosoHandle } from 'react-virtuoso'
import { v4 as uuidv4 } from 'uuid'
import { createStore, useStore } from 'zustand'
import { combine, persist } from 'zustand/middleware'
import { BOOK_MARKS_MAX, RECENT_BOOKS_MAX } from '@/packages/reading-data'
import platform from '@/platform'
import { safeStorage } from './safeStorage'

/** A book that was opened: what the list of books shows, and where the reader goes on from */
export interface RecentBook {
  path: string
  title: string
  author: string
  /** a small cover as a data address, or '' */
  cover: string
  /** the chapter reached, and how far down it (0–1) */
  chapter: number
  at: number
  /** how far in the whole book, 0–1 */
  progress: number
  openedAt: number
}

/** Words of a book marked by the reader: kept as the words and their surroundings (see components/books/anchors.ts) */
export interface BookHighlight {
  id: string
  chapter: number
  text: string
  prefix: string
  suffix: string
  /** the reader's own note on it (the model sees it, when the reader lets it see highlights) */
  note?: string
  createdAt: number
}

/** A place of a book kept for coming back to: the chapter, how far down it, and the words that stand there */
export interface BookBookmark {
  id: string
  chapter: number
  at: number
  label: string
  createdAt: number
}

export interface BookMarks {
  highlights: BookHighlight[]
  bookmarks: BookBookmark[]
}

// UI store for managing UI-related state
// 不能使用immer middleware，会导致RefObject出问题
export const uiStore = createStore(
  persist(
    combine(
      {
        toasts: [] as Toast[],
        quote: '',
        realTheme: localStorage.getItem('initial-theme') === 'dark' ? 'dark' : ('light' as 'light' | 'dark'),
        messageListElement: null as RefObject<HTMLDivElement> | null,
        messageScrolling: null as RefObject<VirtuosoHandle> | null,
        messageScrollingAtTop: false,
        messageScrollingAtBottom: false,
        showSidebar: platform.type !== 'mobile',
        // Rebox: "reading mode" — the input box of a chat is folded away; never saved, a new run starts with it open
        inputCollapsed: false,
        // Rebox: the panel of "Search" next to a selection in a message (see components/session/SelectionSearchPanel.tsx)
        selectionSearch: null as { query: string; nonce: number } | null,
        // Rebox: the source of an answer shown beside the chat (see components/sources/SourcePanel.tsx): the `at`-th of those
        // the answer has; `claim`: the statement it was opened from
        source: null as { sessionId: string; messageId: string; at: number; claim: string } | null,
        // Rebox: the tags the chat list is filtered by (see shared/tags.ts); every chosen tag narrows the list
        tagFilter: [] as string[],
        // Rebox: which notes the notes page shows when a notes folder is chosen: the app's own, or the folder's
        notesSource: 'rebox' as 'rebox' | 'folder',
        openSearchDialog: false,
        // Rebox: the bar "find in this chat" (see components/chat/ChatFindBar.tsx); `at`: the message to begin with
        chatFind: null as { sessionId: string; query: string; at?: string; nonce: number } | null,
        openAboutDialog: false, // 是否展示相关信息的窗口
        inputBoxWebBrowsingMode: false,
        sessionWebBrowsingMap: {} as Record<string, boolean | undefined>,
        // Rebox: the second pass is on for the next message to be sent (anywhere), then it goes off
        secondPassNext: false,
        // Rebox: a copilot called with `/` for the next message to be sent (see packages/copilot-call.ts), then it goes off
        copilotNext: null as import('@/packages/copilot-call').CopilotCall | null,
        // Cache for current session's computed web browsing state (for keyboard shortcut)
        currentWebBrowsingDisplay: { sessionId: '', value: false } as { sessionId: string; value: boolean },
        // several knowledge bases can be attached to one chat
        // the chat being opened from the list (a spinner on its row until it is drawn); not saved
        openingSessionId: null as string | null,
        sessionKnowledgeBaseMap: {} as Record<string, Pick<KnowledgeBase, 'id' | 'name'>[] | undefined>,
        // ZIM books (offline Wikipedia, MedlinePlus…) attached to a session, next to its knowledge base
        sessionZimMap: {} as Record<string, SessionZimBook[] | undefined>,
        newSessionState: {} as {
          knowledgeBases?: Pick<KnowledgeBase, 'id' | 'name'>[]
          zimBooks?: SessionZimBook[]
          webBrowsing?: boolean
          /** a book (EPUB) the new chat is about (see toolsets/book.ts) */
          book?: { path: string; title: string; author: string }
        },
        pictureShow: null as {
          picture: MessagePicture
          extraButtons?: {
            onClick: () => void
            icon: React.ReactNode
          }[]
          onSave?: () => void
        } | null,
        widthFull: false, // Stored UI preference
        // Rebox: the size of type in the reading mode of a document, px; null (to begin with) is the automatic one, which
        // follows the width of the window, until the size buttons are used (see components/notes/DocumentReader.tsx)
        readerFontSize: null as number | null,
        // Rebox: the books opened before (see components/books and routes/books.tsx), the newest first, with the place
        // reached in each; saved between runs, unlike the reading mode itself
        recentBooks: [] as RecentBook[],
        readingMoved: false,
        // Rebox: the sidebar closes once something is chosen in its list (see hooks/useHideSidebarAfterChoice.ts)
        hideSidebarAfterChoice: false,
        // Rebox: the width of the narrow text, in percent of the usual one
        narrowWidth: NARROW_WIDTH_DEFAULT,
        // Rebox: the highlights and bookmarks of each book, by the path of its file
        bookMarks: {} as Record<string, BookMarks>,
        // Rebox: the reading mode takes the whole width of the window (else a column of a comfortable width)
        readerWidthFull: false,
        // Rebox: the preview of a note in the editor follows the text as it is scrolled (and the other way round)
        noteScrollSync: true,
        showCopilotsInNewSession: false,
        sidebarWidth: null as number | null, // Custom sidebar width, null means use default
        // Rebox: the size of the rules and tools by setup, for the counter of a chat without an answer yet
        // (see shared/context/request-overhead.ts)
        overheadBySetup: {} as Record<string, number>,
        // Rebox: the last result of each task the user has seen, by its time (see shared/home.ts)
        seenRuns: {} as Record<string, number>,
      },
      (set, get) => ({
        addToast: (content: string, duration?: number) => {
          const newToast = { id: `toast:${uuidv4()}`, content, duration }
          set((state) => ({
            ...state,
            toasts: [...state.toasts, newToast],
          }))
        },
        removeToast: (id: string) => {
          set((state) => ({
            ...state,
            toasts: state.toasts.filter((toast) => toast.id !== id),
          }))
        },

        // a quoted passage goes into the input box, so the box must be there
        setQuote: (quote: string) => {
          set(quote ? { quote, inputCollapsed: false } : { quote })
        },

        setReaderFontSize: (readerFontSize: number | null) => set({ readerFontSize }),
        // the book that was opened or read: first in the list, with its place; at most 30 are kept
        rememberBook: (book: RecentBook) =>
          set((state) => ({
            recentBooks: [book, ...state.recentBooks.filter((b) => b.path !== book.path)].slice(0, RECENT_BOOKS_MAX),
          })),
        addBookHighlight: (path: string, highlight: BookHighlight) =>
          set((state) => {
            const marks = state.bookMarks[path] ?? { highlights: [], bookmarks: [] }
            return {
              bookMarks: {
                ...state.bookMarks,
                [path]: { ...marks, highlights: [...marks.highlights, highlight].slice(-BOOK_MARKS_MAX) },
              },
            }
          }),
        removeBookHighlight: (path: string, id: string) =>
          set((state) => {
            const marks = state.bookMarks[path]
            if (!marks) return {}
            return {
              bookMarks: {
                ...state.bookMarks,
                [path]: { ...marks, highlights: marks.highlights.filter((h) => h.id !== id) },
              },
            }
          }),
        setBookHighlightNote: (path: string, id: string, note: string) =>
          set((state) => {
            const marks = state.bookMarks[path]
            if (!marks) return {}
            return {
              bookMarks: {
                ...state.bookMarks,
                [path]: {
                  ...marks,
                  highlights: marks.highlights.map((h) => (h.id === id ? { ...h, note: note || undefined } : h)),
                },
              },
            }
          }),
        addBookBookmark: (path: string, bookmark: BookBookmark) =>
          set((state) => {
            const marks = state.bookMarks[path] ?? { highlights: [], bookmarks: [] }
            return {
              bookMarks: {
                ...state.bookMarks,
                [path]: { ...marks, bookmarks: [...marks.bookmarks, bookmark].slice(-BOOK_MARKS_MAX) },
              },
            }
          }),
        removeBookBookmark: (path: string, id: string) =>
          set((state) => {
            const marks = state.bookMarks[path]
            if (!marks) return {}
            return {
              bookMarks: {
                ...state.bookMarks,
                [path]: { ...marks, bookmarks: marks.bookmarks.filter((b) => b.id !== id) },
              },
            }
          }),
        setBookCover: (path: string, cover: string) =>
          set((state) => ({ recentBooks: state.recentBooks.map((b) => (b.path === path ? { ...b, cover } : b)) })),
        forgetBook: (path: string) =>
          set((state) => ({ recentBooks: state.recentBooks.filter((b) => b.path !== path) })),
        setReaderWidthFull: (readerWidthFull: boolean) => set({ readerWidthFull }),

        // one panel at a time beside the chat
        openSelectionSearch: (query: string) => set({ selectionSearch: { query, nonce: Date.now() }, source: null }),
        openSource: (source: { sessionId: string; messageId: string; at: number; claim: string }) =>
          set({ source, selectionSearch: null }),
        closeSource: () => set({ source: null }),
        closeSelectionSearch: () => set({ selectionSearch: null }),

        setInputCollapsed: (inputCollapsed: boolean) => set({ inputCollapsed }),

        setHideSidebarAfterChoice: (hideSidebarAfterChoice: boolean) => set({ hideSidebarAfterChoice }),
        setNarrowWidth: (percent: number) => set({ narrowWidth: clampNarrowWidth(percent) }),

        setShowSidebar: (showSidebar: boolean) => {
          set({ showSidebar })
        },

        setTagFilter: (tagFilter: string[]) => set({ tagFilter }),
        setNoteScrollSync: (noteScrollSync: boolean) => set({ noteScrollSync }),
        setNotesSource: (notesSource: 'rebox' | 'folder') => set({ notesSource, tagFilter: [] }),
        toggleTagFilter: (tag: string) =>
          set((state) => ({
            tagFilter: state.tagFilter.includes(tag)
              ? state.tagFilter.filter((t) => t !== tag)
              : [...state.tagFilter, tag],
          })),

        openChatFind: (sessionId: string, query?: string, at?: string) => {
          set(({ chatFind: now }) => ({
            chatFind: {
              sessionId,
              query: query ?? (now?.sessionId === sessionId ? now.query : ''),
              at,
              nonce: (now?.nonce ?? 0) + 1,
            },
          }))
        },
        closeChatFind: () => set({ chatFind: null }),

        setOpenSearchDialog: (openSearchDialog: boolean) => {
          set({ openSearchDialog })
        },

        setOpenAboutDialog: (openAboutDialog: boolean) => {
          set({ openAboutDialog })
        },

        setInputBoxWebBrowsingMode: (inputBoxWebBrowsingMode: boolean) => {
          set({ inputBoxWebBrowsingMode })
        },

        setPictureShow: (pictureShow: ReturnType<typeof get>['pictureShow']) => {
          set({ pictureShow })
        },

        setWidthFull: (widthFull: boolean) => {
          set({ widthFull })
        },

        setMessageListElement: (messageListElement: RefObject<HTMLDivElement> | null) => {
          set({ messageListElement })
        },

        setMessageScrolling: (messageScrolling: RefObject<VirtuosoHandle> | null) => {
          set({ messageScrolling })
        },

        setMessageScrollingAtTop: (messageScrollingAtTop: boolean) => {
          set({ messageScrollingAtTop })
        },

        setMessageScrollingAtBottom: (messageScrollingAtBottom: boolean) => {
          set({ messageScrollingAtBottom })
        },

        setOpeningSessionId: (openingSessionId: string | null) => {
          set({ openingSessionId })
        },

        setSessionKnowledgeBases: (sessionId: string, knowledgeBases: Pick<KnowledgeBase, 'id' | 'name'>[]) => {
          set((state) => {
            const sessionKnowledgeBaseMap = { ...state.sessionKnowledgeBaseMap }
            if (knowledgeBases.length) sessionKnowledgeBaseMap[sessionId] = knowledgeBases
            else delete sessionKnowledgeBaseMap[sessionId]
            return { sessionKnowledgeBaseMap }
          })
        },

        setSessionZimBooks: (sessionId: string, books: SessionZimBook[]) => {
          set((state) => {
            const sessionZimMap = { ...state.sessionZimMap }
            if (books.length) sessionZimMap[sessionId] = books
            else delete sessionZimMap[sessionId]
            return { sessionZimMap }
          })
        },

        removeSessionKnowledgeBase: (sessionId: string) => {
          set((state) => {
            const newMap = { ...state.sessionKnowledgeBaseMap }
            delete newMap[sessionId]
            const sessionZimMap = { ...state.sessionZimMap }
            delete sessionZimMap[sessionId]
            return { sessionKnowledgeBaseMap: newMap, sessionZimMap }
          })
        },

        /** Rebox: the chats remember their bases after a restart; one that was deleted leaves all of them */
        keepKnowledgeBases: (ids: number[]) => {
          set((state) => {
            const known = new Set(ids)
            const entries = Object.entries(state.sessionKnowledgeBaseMap)
            if (entries.every(([, list]) => (list ?? []).every((kb) => known.has(kb.id)))) return state
            return {
              sessionKnowledgeBaseMap: Object.fromEntries(
                entries
                  .map(([id, list]) => [id, (list ?? []).filter((kb) => known.has(kb.id))] as const)
                  .filter(([, list]) => list.length > 0)
              ),
            }
          })
        },

        getSessionWebBrowsing: (sessionId: string) => {
          return get().sessionWebBrowsingMap[sessionId]
        },

        setSecondPassNext: (on: boolean) => set({ secondPassNext: on }),
        setCopilotNext: (call: import('@/packages/copilot-call').CopilotCall | null) => set({ copilotNext: call }),

        setSessionWebBrowsing: (sessionId: string, enabled: boolean) => {
          set((state) => ({
            sessionWebBrowsingMap: {
              ...state.sessionWebBrowsingMap,
              [sessionId]: enabled,
            },
            // Update cache if it's for the current session (avoid race condition with kbd shortcut)
            currentWebBrowsingDisplay:
              state.currentWebBrowsingDisplay.sessionId === sessionId
                ? { sessionId, value: enabled }
                : state.currentWebBrowsingDisplay,
          }))
        },

        clearSessionWebBrowsing: (sessionId: string = 'new') => {
          set((state) => {
            const newMap = { ...state.sessionWebBrowsingMap }
            delete newMap[sessionId]
            // Clear cache if it's for the cleared session
            const updates: {
              sessionWebBrowsingMap: typeof newMap
              currentWebBrowsingDisplay?: typeof state.currentWebBrowsingDisplay
            } = { sessionWebBrowsingMap: newMap }
            if (state.currentWebBrowsingDisplay.sessionId === sessionId) {
              updates.currentWebBrowsingDisplay = { sessionId: '', value: false }
            }
            return updates
          })
        },

        // Update the cached display value (for kbd shortcut to work)
        updateCurrentWebBrowsingDisplay: (sessionId: string, value: boolean) => {
          set({ currentWebBrowsingDisplay: { sessionId, value } })
        },

        // Toggle web browsing for a session using the cached display value
        toggleSessionWebBrowsing: (sessionId: string) => {
          const { currentWebBrowsingDisplay } = get()
          // Use cached display value if it matches the session, otherwise fallback to stored value
          const currentValue =
            currentWebBrowsingDisplay.sessionId === sessionId
              ? currentWebBrowsingDisplay.value
              : (get().sessionWebBrowsingMap[sessionId] ?? false)
          const newValue = !currentValue
          set((state) => ({
            sessionWebBrowsingMap: {
              ...state.sessionWebBrowsingMap,
              [sessionId]: newValue,
            },
            // Update cache to keep it in sync
            currentWebBrowsingDisplay: { sessionId, value: newValue },
          }))
        },

        setNewSessionState: (
          newSessionState:
            | ReturnType<typeof get>['newSessionState']
            | ((prev: ReturnType<typeof get>['newSessionState']) => ReturnType<typeof get>['newSessionState'])
        ) => {
          set({
            newSessionState:
              typeof newSessionState === 'function' ? newSessionState(get().newSessionState) : newSessionState,
          })
        },

        setShowCopilotsInNewSession: (showCopilotsInNewSession: boolean) => {
          set({ showCopilotsInNewSession })
        },

        setSidebarWidth: (sidebarWidth: number | null) => {
          set({ sidebarWidth })
        },
      })
    ),
    {
      name: 'ui-store',
      // 1: the size of type of the reading mode began as a fixed 17 (v0.1.125) and is "automatic" (null) now; those who
      // never chose a size have the 17 saved all the same
      version: 1,
      migrate: (persisted, version) => {
        const state = persisted as { readerFontSize?: number | null }
        if (version < 1 && state?.readerFontSize === 17) state.readerFontSize = null
        return state as never
      },
      partialize: (state) => ({
        widthFull: state.widthFull,
        readerFontSize: state.readerFontSize,
        readerWidthFull: state.readerWidthFull,
        // saved in the app's storage (see stores/readingData.ts); kept here only until they have moved there
        readingMoved: state.readingMoved,
        ...(state.readingMoved ? {} : { recentBooks: state.recentBooks, bookMarks: state.bookMarks }),
        noteScrollSync: state.noteScrollSync,
        showCopilotsInNewSession: state.showCopilotsInNewSession,
        sidebarWidth: state.sidebarWidth,
        hideSidebarAfterChoice: state.hideSidebarAfterChoice,
        narrowWidth: state.narrowWidth,
        overheadBySetup: state.overheadBySetup,
        seenRuns: state.seenRuns,
        sessionWebBrowsingMap: state.sessionWebBrowsingMap,
        sessionKnowledgeBaseMap: state.sessionKnowledgeBaseMap,
        sessionZimMap: state.sessionZimMap,
      }),
      storage: safeStorage,
    }
  )
)

export function useUIStore<U>(selector: Parameters<typeof useStore<typeof uiStore, U>>[1]) {
  return useStore<typeof uiStore, U>(uiStore, selector)
}
