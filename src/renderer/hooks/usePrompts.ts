import { fragmentKind, PROMPT_TAGS, type Prompt, promptOf, promptText } from '@shared/fragments'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { notesFolder } from '@/packages/notes-folder'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'
import { useNotes } from './useNotes'

/** The fragments with the tag #prompt, and the files of the notes folder that have it (looked at only when `wanted`) */
export function usePrompts(wanted: boolean) {
  const { notes } = useNotes()
  const folder = useSettingsStore((s) => (platform.type === 'desktop' ? s.notesFolder?.trim() : ''))
  const { data: files } = useQuery({
    queryKey: ['prompts-of-notes-folder', folder],
    enabled: wanted && !!folder,
    staleTime: 5000,
    queryFn: async (): Promise<Prompt[]> => {
      // a note must have all the tags asked for, so each spelling is asked for on its own
      const lists = await Promise.all(PROMPT_TAGS.map((tag) => notesFolder.list('', [tag]).catch(() => null)))
      const found = new Map(lists.flatMap((l) => l?.notes ?? []).map((n) => [n.id, n]))
      return [...found.values()].map((n) => ({
        ...promptOf(`file:${n.id}`, n.preview, n.name),
        text: n.more ? undefined : n.preview,
      }))
    },
  })
  const prompts = useMemo(
    () => [
      ...notes.filter((n) => fragmentKind(n.text) === 'prompt').map((n) => promptOf(n.id, n.text)),
      ...(files ?? []),
    ],
    [notes, files]
  )
  /** What goes into the input; a long file is read now */
  const read = useCallback(
    async (prompt: Prompt) => promptText(prompt.text ?? (await notesFolder.read(prompt.id.replace(/^file:/, ''))).text),
    []
  )
  return { prompts, read }
}
