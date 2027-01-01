import { emptySpending, type SpendingData, type Spent, spend } from '@shared/spending'
import { createStore, useStore } from 'zustand'
import storage, { StorageKey } from '@/storage'

/**
 * The sums of what was spent, by month and by chat. They are numbers only, kept on this computer: they are not in the
 * exported data and are sent nowhere.
 */
export const spendingStore = createStore<SpendingData & { loaded: boolean }>(() => ({
  ...emptySpending(),
  loaded: false,
}))
export const useSpending = <T>(pick: (data: SpendingData) => T): T => useStore(spendingStore, pick)

let loading: Promise<void> | undefined
function load(): Promise<void> {
  loading ??= storage
    .getItem<Partial<SpendingData> | null>(StorageKey.Spending, null)
    .then((kept) => {
      spendingStore.setState({ months: kept?.months ?? {}, chats: kept?.chats ?? {}, loaded: true })
    })
    .catch((err) => {
      // tried again with the next step: sums that could not be read must not be written over
      loading = undefined
      throw err
    })
  return loading
}
export const loadSpending = () => load().catch((err) => console.warn('the spending could not be read', err))

// one change after another: each is made over what the one before left
let queue: Promise<void> = Promise.resolve()

/** `before`: the cost of a chat's earlier answers; it is asked when the chat is counted for the first time */
export function record(
  spent: Spent,
  before?: () => { usd: number; answers: number } | Promise<{ usd: number; answers: number } | undefined> | undefined
): Promise<void> {
  queue = queue
    .then(async () => {
      await load()
      const isNew = !!spent.sessionId && !spendingStore.getState().chats[spent.sessionId]
      const earlier = isNew ? await before?.() : undefined
      const { months, chats } = spendingStore.getState()
      const next = spend({ months, chats }, spent, earlier)
      spendingStore.setState(next)
      await storage.setItemNow(StorageKey.Spending, next)
    })
    .catch((err) => console.warn('could not write down what was spent', err))
  return queue
}

/** The sums of chats that are gone go too; those of the months stay */
export function forgetChats(existing: Set<string>): Promise<void> {
  // an empty list is more likely one that was not read
  if (existing.size === 0) return queue
  queue = queue
    .then(async () => {
      await load()
      const { months, chats } = spendingStore.getState()
      const left = Object.fromEntries(Object.entries(chats).filter(([id]) => existing.has(id)))
      if (Object.keys(left).length === Object.keys(chats).length) return
      spendingStore.setState({ chats: left })
      await storage.setItemNow(StorageKey.Spending, { months, chats: left })
    })
    .catch((err) => console.warn('could not tidy up the spending', err))
  return queue
}
