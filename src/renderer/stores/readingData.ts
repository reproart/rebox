/**
 * Highlights, bookmarks and opened books live in memory in `uiStore` and are saved in the app's storage (not in
 * localStorage, where earlier versions kept them): there is room there, a failed save is noticed, and a backup takes them.
 */
import i18n from '@/i18n'
import { getLogger } from '@/lib/utils'
import { mergeBookMarks, mergeRecentBooks } from '@/packages/reading-data'
import storage, { StorageKey } from '@/storage'
import * as toastActions from './toastActions'
import { uiStore } from './uiStore'

const log = getLogger('reading-data')

function failed(error: unknown) {
  log.error('could not save highlights, bookmarks and books', error)
  const message = error instanceof Error ? error.message : String(error)
  toastActions.add(i18n.t('Could not save highlights and bookmarks: {{error}}', { error: message }), 8000)
}

let stop: (() => void) | null = null

/** Reads what is saved (moving what an earlier version left in localStorage), then saves every change */
export async function initReadingData(): Promise<void> {
  stop?.()
  stop = null
  try {
    const marks = await storage.getItem<unknown>(StorageKey.BookMarks, null)
    const recent = await storage.getItem<unknown>(StorageKey.RecentBooks, null)
    const { readingMoved, bookMarks, recentBooks } = uiStore.getState()
    const next = {
      bookMarks: mergeBookMarks(marks, readingMoved ? {} : bookMarks),
      recentBooks: mergeRecentBooks(recent, readingMoved ? [] : recentBooks),
    }
    if (!readingMoved) {
      await storage.setItemNow(StorageKey.BookMarks, next.bookMarks)
      await storage.setItemNow(StorageKey.RecentBooks, next.recentBooks)
    }
    // only now, with the copy in the storage written, does localStorage drop its own
    uiStore.setState({ ...next, readingMoved: true })
    stop = uiStore.subscribe((state, before) => {
      if (state.bookMarks !== before.bookMarks) {
        storage.setItemNow(StorageKey.BookMarks, state.bookMarks).catch(failed)
      }
      if (state.recentBooks !== before.recentBooks) {
        storage.setItemNow(StorageKey.RecentBooks, state.recentBooks).catch(failed)
      }
    })
  } catch (error) {
    // nothing is overwritten: what could not be read stays as it is
    failed(error)
  }
}
