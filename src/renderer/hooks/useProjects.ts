import { type Project, parseProject, projectText, withoutProjectTag } from '@shared/projects'
import { PROJECT_TAGS } from '@shared/tags'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { notesFolder } from '@/packages/notes-folder'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'
import { useNotes } from './useNotes'

/** A project with where its text is: a fragment of the app, or a file of the notes folder */
export type StoredProject = Project & { text: string; from: { kind: 'note' | 'file'; id: string } }

/** The projects (shared/projects.ts): each tag once, the app's own fragments before files, the oldest first */
export function useProjects() {
  const { t } = useTranslation()
  const { notes, add, update } = useNotes()
  const queryClient = useQueryClient()
  const folder = useSettingsStore((s) => (platform.type === 'desktop' ? s.notesFolder?.trim() : ''))
  const { data: files } = useQuery({
    queryKey: ['projects-of-notes-folder', folder],
    enabled: !!folder,
    staleTime: 3000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const lists = await Promise.all(PROJECT_TAGS.map((tag) => notesFolder.list('', [tag]).catch(() => null)))
      const found = new Map(lists.flatMap((l) => l?.notes ?? []).map((n) => [n.id, n]))
      const texts = await Promise.all(
        // the preview may be cut: a project needs its whole list
        [...found.values()].map(async (n) => ({
          id: n.id,
          text: (await notesFolder.read(n.id).catch(() => null))?.text,
        }))
      )
      return texts.flatMap((f) => (f.text === undefined ? [] : [{ id: f.id, text: f.text }]))
    },
  })

  const projects = useMemo(() => {
    const out = new Map<string, StoredProject>()
    const put = (text: string, from: StoredProject['from']) => {
      const project = parseProject(text)
      if (project && !out.has(project.tag)) out.set(project.tag, { ...project, text, from })
    }
    for (const n of [...notes].reverse()) put(n.text, { kind: 'note', id: n.id })
    for (const f of files ?? []) put(f.text, { kind: 'file', id: f.id })
    return [...out.values()]
  }, [notes, files])

  /**
   * Changes the text of a project as it is now; false when `change` gives null (the text is not the one it was made
   * for) or the file was changed at the same moment.
   */
  const change = useCallback(
    async (project: StoredProject, edit: (text: string) => string | null): Promise<boolean> => {
      const { kind, id } = project.from
      if (kind === 'note') {
        const now = notes.find((n) => n.id === id)?.text
        const next = now === undefined ? null : edit(now)
        if (next === null) return false
        await update(id, next)
        return true
      }
      const { text, mtimeMs } = await notesFolder.read(id)
      const next = edit(text)
      const saved = next !== null && (await notesFolder.write(id, next, mtimeMs)).ok
      await queryClient.invalidateQueries({ queryKey: ['projects-of-notes-folder'] })
      return saved
    },
    [notes, update, queryClient]
  )

  /** Makes a tag a project: a fragment with places for the goal, the instructions and the list */
  const pin = useCallback(
    (tag: string) =>
      add(projectText(tag, { instructions: t('Instructions'), todo: t('To do'), project: PROJECT_TAGS[0] })),
    [add, t]
  )
  const unpin = useCallback((project: StoredProject) => change(project, withoutProjectTag), [change])

  return { projects, change, pin, unpin }
}
