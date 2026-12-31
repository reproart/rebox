import { filterPrompts, type Prompt } from '@shared/fragments'
import type { CopilotDetail } from '@shared/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useMyCopilots } from '@/hooks/useCopilots'
import { usePrompts } from '@/hooks/usePrompts'
import { useZimLibrary } from '@/hooks/zim'
import { filterCopilots, makeCopilotCall, slashQuery } from '@/packages/copilot-call'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

/** What `/` offers: a copilot for the next message, or a prompt to put into the input */
export type SlashItem = { kind: 'copilot'; copilot: CopilotDetail } | { kind: 'prompt'; prompt: Prompt }

/**
 * Calling a copilot with `/` (see packages/copilot-call.ts): while the input holds only a slash and a name being
 * typed, the list of copilots is open above it. Arrows move, Enter or Tab picks, Escape closes. Picking clears the
 * input and puts the copilot on the next message (a chip above the input shows it, with a cross to take it off).
 * The prompts among the fragments (shared/fragments.ts) stand under the copilots: picking one puts its text there.
 */
export function useCopilotSlash(options: {
  clearInput: () => void
  focusInput: () => void
  /** puts the text of a prompt in the place of what was typed */
  setInput: (text: string) => void
}) {
  const { clearInput, focusInput, setInput } = options
  const { copilots } = useMyCopilots()
  const { data: knowledgeBases } = useKnowledgeBases()
  const { status: zim } = useZimLibrary()
  const setCopilotNext = useUIStore((s) => s.setCopilotNext)

  const [value, setValue] = useState('')
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [index, setIndex] = useState(0)

  const query = slashQuery(value)
  const { prompts, read } = usePrompts(query !== null)
  const items = useMemo<SlashItem[]>(
    () =>
      query === null
        ? []
        : [
            ...filterCopilots(copilots, query).map((copilot) => ({ kind: 'copilot' as const, copilot })),
            ...filterPrompts(prompts, query).map((prompt) => ({ kind: 'prompt' as const, prompt })),
          ],
    [copilots, prompts, query]
  )
  const open = query !== null && dismissed !== value && items.length > 0

  // a new list starts at its first item
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when what was typed changes
  useEffect(() => setIndex(0), [query])

  const pick = useCallback(
    (item: SlashItem) => {
      if (item.kind === 'prompt') {
        void read(item.prompt)
          .then((text) => {
            setInput(text)
            focusInput()
          })
          .catch((err) => toastActions.add(err instanceof Error ? err.message : String(err), 4000))
        return
      }
      const { copilot } = item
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
    [setCopilotNext, knowledgeBases, zim, clearInput, focusInput, setInput, read]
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
