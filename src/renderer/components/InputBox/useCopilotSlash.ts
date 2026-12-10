import type { CopilotDetail } from '@shared/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useMyCopilots } from '@/hooks/useCopilots'
import { useZimLibrary } from '@/hooks/zim'
import { filterCopilots, makeCopilotCall, slashQuery } from '@/packages/copilot-call'
import { useUIStore } from '@/stores/uiStore'

/**
 * Calling a copilot with `/` (see packages/copilot-call.ts): while the input holds only a slash and a name being
 * typed, the list of copilots is open above it. Arrows move, Enter or Tab picks, Escape closes. Picking clears the
 * input and puts the copilot on the next message (a chip above the input shows it, with a cross to take it off).
 */
export function useCopilotSlash(options: { clearInput: () => void; focusInput: () => void }) {
  const { clearInput, focusInput } = options
  const { copilots } = useMyCopilots()
  const { data: knowledgeBases } = useKnowledgeBases()
  const { status: zim } = useZimLibrary()
  const setCopilotNext = useUIStore((s) => s.setCopilotNext)

  const [value, setValue] = useState('')
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [index, setIndex] = useState(0)

  const query = slashQuery(value)
  const items = useMemo(() => (query === null ? [] : filterCopilots(copilots, query)), [copilots, query])
  const open = query !== null && dismissed !== value && items.length > 0

  // a new list starts at its first item
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when what was typed changes
  useEffect(() => setIndex(0), [query])

  const pick = useCallback(
    (copilot: CopilotDetail) => {
      setCopilotNext(
        makeCopilotCall(copilot, {
          knowledgeBases: knowledgeBases?.map((kb) => ({ id: kb.id, name: kb.name })),
          zimBookIds: zim?.books.map((b) => b.id),
        })
      )
      clearInput()
      setValue('')
      focusInput()
    },
    [setCopilotNext, knowledgeBases, zim, clearInput, focusInput]
  )

  /** True when the key was for the list (the input box must then do nothing with it) */
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent): boolean => {
      if (!open) return false
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          setIndex((i) => (i + 1) % items.length)
          return true
        case 'ArrowUp':
          event.preventDefault()
          setIndex((i) => (i - 1 + items.length) % items.length)
          return true
        case 'Enter':
        case 'Tab':
          if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
          event.preventDefault()
          pick(items[Math.min(index, items.length - 1)])
          return true
        case 'Escape':
          event.preventDefault()
          setDismissed(value)
          return true
        default:
          return false
      }
    },
    [open, items, index, pick, value]
  )

  return {
    onValueChange: setValue,
    handleKeyDown,
    menu: { open, items, index, onPick: pick, onHover: setIndex },
  }
}
