import { excerpt } from '@shared/home'
import { addTask } from '@shared/projects'
import { extractTags } from '@shared/tags'
import { IconArrowBackUp, IconListCheck, IconNotes, IconSearch } from '@tabler/icons-react'
import { type FC, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { saveNoteToCurrentSource } from '@/packages/notes-folder'
import { domToMarkdown } from '@/utils/dom-to-markdown'
import { cleanSearchQuery } from '@/utils/selection-search'
import { useProjects } from '@/hooks/useProjects'
import { getSession, useSession } from '@/stores/chatStore'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

/**
 * The text of a selection as a quote for the input box: every line behind "> ", and an empty line
 * after it where the reply is typed. Runs of empty lines are squeezed to one.
 */
export function formatSelectionQuote(selected: string): string {
  const lines = selected
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
  return `${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}

const MESSAGE_BODY = '.msg-content'
const PILL_HEIGHT = 36
/** with the to-do button, which is there in a chat of a project */
const PILL_WIDTH = 340
const GAP = 6

/** The element of a message body a selection node is in */
function bodyOf(node: Node | null): Element | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null)
  return element?.closest(MESSAGE_BODY) ?? null
}

/** The selection when it is real text inside one message body, with where to put the button */
export function readMessageSelection(selection: Selection | null) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const body = bodyOf(selection.anchorNode)
  if (!body || body !== bodyOf(selection.focusNode)) return null
  const text = selection.toString()
  if (!text.trim()) return null
  // where it came from, for a note (see Message.tsx)
  const origin = {
    sessionId: (body as HTMLElement).dataset?.sessionId,
    messageId: (body as HTMLElement).dataset?.messageId,
  }
  const range = selection.getRangeAt(0)
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects[rects.length - 1] ?? first
  // above the first line; below the last one when the first is at the top edge
  const above = first.top - PILL_HEIGHT - GAP
  const top = above >= 8 ? above : last.bottom + GAP
  const left = Math.min(Math.max(8, first.left), window.innerWidth - PILL_WIDTH - 8)
  // the same passage as Markdown (links, lists, code), for a note
  const markdown = domToMarkdown(range.cloneContents())
  return { text, markdown: markdown || text, top, left, ...origin }
}

/**
 * "Reply" next to a selection inside a message: puts the selected text into the input box as a quote,
 * so the answer can be typed under it.
 */
export const SelectionReply: FC = () => {
  const { t } = useTranslation()
  const setQuote = useUIStore((state) => state.setQuote)
  const openSelectionSearch = useUIStore((state) => state.openSelectionSearch)
  const [pill, setPill] = useState<{
    text: string
    /** the selection as Markdown, for a note */
    markdown?: string
    top: number
    left: number
    sessionId?: string
    messageId?: string
  } | null>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  // the project the chat belongs to: its tag is in the chat's name
  const { projects, change } = useProjects()
  const { session } = useSession(pill?.sessionId ?? null)
  const tags = pill && session ? extractTags(session.name) : []
  const project = projects.find((p) => tags.includes(p.tag))

  useEffect(() => {
    // after the mouse button or the key is released: not while the selection is still being dragged
    const check = () => setPill(readMessageSelection(window.getSelection()))
    const onUp = () => window.setTimeout(check, 0)
    const onDown = (e: MouseEvent) => {
      if (!pillRef.current?.contains(e.target as Node)) setPill(null)
    }
    const hide = () => setPill(null)
    const onSelectionChange = () => {
      if (window.getSelection()?.isCollapsed) setPill(null)
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('selectionchange', onSelectionChange)
    // the button belongs to the place on the screen where the text was: it goes when the page moves
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])

  const reply = useCallback(() => {
    if (!pill) return
    setQuote(formatSelectionQuote(pill.text))
    window.getSelection()?.removeAllRanges()
    setPill(null)
  }, [pill, setQuote])

  // the selected words are looked up in a panel beside the chat (see SelectionSearchPanel)
  const search = useCallback(() => {
    if (!pill) return
    openSelectionSearch(cleanSearchQuery(pill.text))
    window.getSelection()?.removeAllRanges()
    setPill(null)
  }, [pill, openSelectionSearch])

  const saveToNotes = useCallback(async () => {
    if (!pill) return
    const chat = pill.sessionId ? await getSession(pill.sessionId).catch(() => null) : null
    const saved = await saveNoteToCurrentSource(
      pill.markdown ?? pill.text,
      pill.sessionId
        ? { sessionId: pill.sessionId, sessionName: chat?.name ?? '', messageId: pill.messageId }
        : undefined
    )
    window.getSelection()?.removeAllRanges()
    setPill(null)
    if (saved) toastActions.add(t('Saved to notes'), 2000)
  }, [pill, t])

  const addToProject = useCallback(async () => {
    if (!pill || !project) return
    const what = excerpt(pill.text, 300)
    const saved = await change(project, (text) => addTask(text, what)).catch(() => false)
    window.getSelection()?.removeAllRanges()
    setPill(null)
    toastActions.add(
      saved
        ? t('To do in "{{name}}": {{what}}', { name: project.name, what: excerpt(what, 60) })
        : t('The text of the project has changed meanwhile; look at it and try again.'),
      3000
    )
  }, [pill, project, change, t])

  if (!pill) return null
  const buttonClass =
    'flex items-center gap-1.5 bg-transparent border-0 px-3 text-sm text-chatbox-secondary hover:bg-chatbox-background-secondary cursor-pointer h-full'
  return createPortal(
    <div
      ref={pillRef}
      // the click must not take the selection away before it is read
      onMouseDown={(e) => e.preventDefault()}
      className="flex items-center rounded-xl border border-solid border-chatbox-border-primary bg-chatbox-background-primary shadow-md overflow-hidden"
      style={{ position: 'fixed', top: pill.top, left: pill.left, height: PILL_HEIGHT, zIndex: 1000 }}
    >
      <button type="button" onClick={reply} className={buttonClass}>
        {t('Reply')}
        <IconArrowBackUp size={16} />
      </button>
      <span className="self-stretch w-px bg-chatbox-border-primary" />
      <button
        type="button"
        onClick={() => void saveToNotes()}
        className={buttonClass}
        aria-label={t('Save to notes') ?? undefined}
      >
        {t('Note')}
        <IconNotes size={16} />
      </button>
      {project && (
        <>
          <span className="self-stretch w-px bg-chatbox-border-primary" />
          <button
            type="button"
            onClick={() => void addToProject()}
            className={buttonClass}
            title={t('Put it on the to-do list of "{{name}}"', { name: project.name }) ?? undefined}
          >
            {t('To do')}
            <IconListCheck size={16} />
          </button>
        </>
      )}
      <span className="self-stretch w-px bg-chatbox-border-primary" />
      <button
        type="button"
        onClick={search}
        className={buttonClass}
        aria-label={t('Search the web for this') ?? undefined}
      >
        {t('Search')}
        <IconSearch size={16} />
      </button>
    </div>,
    document.body
  )
}

export default SelectionReply
