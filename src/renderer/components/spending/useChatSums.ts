import { type ChatSums, chatUsd } from '@shared/spending'
import type { Session } from '@shared/types'
import { useEffect, useMemo } from 'react'
import { useModelRegistryVersion } from '@/packages/model-registry'
import { savedCost } from '@/packages/spending/billing'
import { loadSpending, useSpending } from '@/packages/spending/store'

/** What a chat cost; null when nothing of it has a price. A chat from before the counting is worked out from its answers. */
export function useChatSums(session: Session | null | undefined): { usd: number; sums: ChatSums } | null {
  const registry = useModelRegistryVersion()
  const kept = useSpending((d) => (session ? d.chats[session.id] : undefined))
  useEffect(() => void loadSpending(), [])
  return useMemo(() => {
    if (!session) return null
    const before = kept ? undefined : savedCost(session)
    const sums: ChatSums | undefined =
      kept ?? (before ? { usd: {}, answers: 0, saved: 0, unknown: 0, cut: 0, pictures: 0, before } : undefined)
    if (!sums) return null
    return chatUsd(sums) > 0 || sums.pictures > 0 || sums.unknown > 0 ? { usd: chatUsd(sums), sums } : null
    // the prices may have come later than the chat was opened
  }, [session, kept, registry])
}
