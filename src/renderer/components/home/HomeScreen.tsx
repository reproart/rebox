import { Flex, Stack, Text, UnstyledButton } from '@mantine/core'
import {
  byKind,
  excerpt,
  type HomeChat,
  homeTags,
  nextTask,
  noteTitle,
  type TaggedItem,
  taggedItems,
  unseenRuns,
  whereStopped,
} from '@shared/home'
import { displayName, isProjectTag } from '@shared/tags'
import type { SessionMetaRecord } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import {
  IconAlertCircle,
  IconBook2,
  IconCalendarClock,
  IconFileText,
  IconMessage,
  IconNote,
  IconPin,
  IconVocabulary,
  type TablerIcon,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import clsx from 'clsx'
import { type FC, type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip } from '@/components/common/Chip'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useNotes } from '@/hooks/useNotes'
import { type StoredProject, useProjects } from '@/hooks/useProjects'
import { useSeenRuns } from '@/hooks/useSeenRuns'
import { useTasks } from '@/hooks/useTasks'
import { useWhen } from '@/hooks/useWhen'
import { navigateToSettings } from '@/modals/Settings'
import { notesFolder } from '@/packages/notes-folder'
import { runTaskNow } from '@/packages/tasks'
import platform from '@/platform'
import { getSession, useAllSessionMeta } from '@/stores/chatStore'
import { switchCurrentSession } from '@/stores/sessionActions'
import { useSettingsStore } from '@/stores/settingsStore'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'
import { ProjectView } from './ProjectView'

const TAGS_SHOWN = 10
/** Of each kind; the rest comes with a click */
const ITEMS_SHOWN = 10

/** The last words of a chat: of its answer, or of the question when there is no answer */
function useLastWords(chatId: string | undefined, at: number) {
  const { data } = useQuery({
    queryKey: ['home-last-words', chatId, at],
    enabled: !!chatId,
    queryFn: async () => {
      const session = await getSession(chatId as string)
      const said = (session?.messages ?? []).filter((m) => m.role !== 'system' && !m.isSummary)
      for (let i = said.length - 1; i >= 0; i--) {
        const text = excerpt(getMessageText(said[i], false, false))
        if (text) return text
      }
      return ''
    },
  })
  return data ?? ''
}

/**
 * What the chat list does not show: results that came while the user was away, where they stopped, what is next; and
 * with a tag chosen, all that carries it. A part with nothing in it is left out. The input box under it is that of a
 * new chat (see routes/index.tsx).
 */
export const HomeScreen: FC<{ tag?: string; onTag: (tag?: string) => void; empty: ReactNode }> = ({
  tag,
  onTag,
  empty,
}) => {
  const { t } = useTranslation()
  const { tasks } = useTasks()
  const { notes } = useNotes()
  const books = useUIStore((s) => s.recentBooks)
  const byActivity = useSettingsStore((s) => s.chatListSort !== 'manual')
  const meta = useAllSessionMeta(true)
  const chats = useMemo<HomeChat[] | null>(
    () =>
      meta &&
      meta
        .filter((s: SessionMetaRecord) => !s.hidden)
        // in a list ordered by hand the order says nothing about time
        .map((s) => ({
          id: s.id,
          name: s.name,
          hasTelegram: s.hasTelegram,
          at: byActivity ? s.sortOrder : s.createdAt,
        })),
    [meta, byActivity]
  )

  const folder = useSettingsStore((s) => (platform.type === 'desktop' ? s.notesFolder?.trim() : ''))
  const { data: files } = useQuery({
    queryKey: ['home-notes-folder', folder, tag],
    enabled: !!folder,
    // a folder that is gone is told about on the notes page
    queryFn: () => notesFolder.list('', tag ? [tag] : []).catch(() => null),
    placeholderData: (before) => before,
  })

  const { data: bases } = useKnowledgeBases()
  const { projects } = useProjects()
  // #project only says that another tag is one
  const tags = useMemo(
    () =>
      homeTags({ chats: chats ?? [], notes, tasks, folderTags: files?.tags ?? [], bases }).filter(
        (x) => !isProjectTag(x.tag)
      ),
    [chats, notes, tasks, files, bases]
  )
  const project = projects.find((p) => p.tag === tag)
  // the chats are read in a moment: until then neither a list nor a greeting is right
  if (!chats) return null

  return (
    <div className="flex-1 min-h-0 overflow-y-auto" data-testid="home-screen">
      <Stack gap="xl" className="w-full max-w-narrow mx-auto min-h-full" px="md" py="lg">
        {tags.length > 0 && <Tags tags={tags} projects={projects} chosen={tag} onTag={onTag} />}
        {tag ? (
          <ProjectView tag={tag} project={project}>
            <Tagged
              // the lists of another tag begin short again
              key={tag}
              items={taggedItems(tag, { chats, notes, tasks, files: files?.notes ?? [], bases }).filter(
                // the text of the project is what stands beside the list
                (x) => !(project && x.kind === project.from.kind && x.id === project.from.id)
              )}
            />
          </ProjectView>
        ) : (
          <Overview chats={chats} tasks={tasks} notes={notes} books={books} empty={empty} />
        )}
      </Stack>
    </div>
  )
}

const Tags: FC<{
  tags: { tag: string }[]
  projects: StoredProject[]
  chosen?: string
  onTag: (tag?: string) => void
}> = ({ tags: every, projects, chosen, onTag }) => {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  // the projects come first, under their names, with how much is left to do
  const tags = every.filter((x) => !projects.some((p) => p.tag === x.tag))
  const first = tags.slice(0, TAGS_SHOWN)
  // the chosen one is always there
  const known = !chosen || projects.some((p) => p.tag === chosen) || first.some((x) => x.tag === chosen)
  const shown = all ? tags : known ? first : [...first, { tag: chosen }]
  return (
    <Flex wrap="wrap" gap={4} role="group" aria-label={t('Tags') ?? 'Tags'} data-testid="home-tags">
      <Chip label={t('Everything') ?? ''} on={!chosen} onClick={() => onTag(undefined)} />
      {projects.map((p) => (
        <Chip
          key={p.tag}
          label={p.name}
          strong
          count={p.tasks.filter((x) => !x.done).length}
          on={p.tag === chosen}
          onClick={() => onTag(p.tag === chosen ? undefined : p.tag)}
        />
      ))}
      {shown.map(({ tag }) => (
        <Chip key={tag} label={`#${tag}`} on={tag === chosen} onClick={() => onTag(tag === chosen ? undefined : tag)} />
      ))}
      {tags.length > TAGS_SHOWN && !all && <Chip label={t('All tags') ?? ''} onClick={() => setAll(true)} />}
    </Flex>
  )
}

const Section: FC<{ name: string; action?: ReactNode; children: ReactNode }> = ({ name, action, children }) => (
  <section aria-label={name}>
    <Flex justify="space-between" align="center" mb={4}>
      <Text size="xs" fw={500} c="chatbox-tertiary">
        {name}
      </Text>
      {action}
    </Flex>
    {children}
  </section>
)

/** One line: an icon, a name, a few grey words, a time. `more` stands under it. */
const Row: FC<{
  icon: TablerIcon
  name: string
  words?: string
  when?: string
  more?: ReactNode
  error?: boolean
  onOpen: () => void
}> = ({ icon: Icon, name, words, when, more, error, onOpen }) => (
  <Flex gap="sm" px="xs" mx={-8} className="rounded-md hover:bg-[var(--rebox-hover)]">
    <Icon
      size={16}
      className={clsx('flex-none mt-[9px]', error ? 'text-chatbox-tint-error' : 'text-chatbox-tint-tertiary')}
    />
    <div className="flex-1 min-w-0">
      <UnstyledButton onClick={onOpen} className="w-full" py={6}>
        <Flex align="baseline" gap="sm">
          <Text size="sm" fw={500} truncate="end" className={words ? 'flex-none max-w-[60%]' : 'flex-1 min-w-0'}>
            {name}
          </Text>
          {words !== undefined && words !== '' && (
            <Text size="sm" c="chatbox-tertiary" truncate="end" className="flex-1 min-w-0">
              {words}
            </Text>
          )}
          {when && (
            <Text size="xs" c="chatbox-tertiary" className="flex-none ml-auto">
              {when}
            </Text>
          )}
        </Flex>
      </UnstyledButton>
      {more}
    </div>
  </Flex>
)

const Overview: FC<{
  chats: HomeChat[]
  tasks: ReturnType<typeof useTasks>['tasks']
  notes: ReturnType<typeof useNotes>['notes']
  books: { path: string; title: string; progress: number; openedAt: number }[]
  empty: ReactNode
}> = ({ chats, tasks, notes, books, empty }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const when = useWhen()
  const { seen, markSeen } = useSeenRuns()
  // one moment for the whole screen
  const [now] = useState(() => Date.now())
  const runs = unseenRuns(tasks, seen, Math.max(now, ...tasks.map((x) => x.lastRun?.at ?? 0)))
  const { chat, book, note } = whereStopped({ chats, books, notes, runs }, now)
  const next = nextTask(tasks, now)
  const words = useLastWords(chat?.id, chat?.at ?? 0)

  if (runs.length === 0 && !chat && !book && !note && !next) return empty
  return (
    <>
      {runs.length > 0 && (
        <Section
          name={t('While you were away')}
          action={
            <UnstyledButton onClick={() => markSeen(runs)}>
              <Text size="xs" c="chatbox-tertiary">
                {t('Mark as seen')}
              </Text>
            </UnstyledButton>
          }
        >
          {runs.map((task) => (
            <RunRow key={task.id} task={task} when={when(task.lastRun.at)} onSeen={() => markSeen([task])} />
          ))}
        </Section>
      )}
      {(chat || book || note) && (
        <Section name={t('Pick up where you left off')}>
          {chat && (
            <Row
              icon={IconMessage}
              name={displayName(chat.name)}
              words={words}
              when={when(chat.at)}
              onOpen={() => switchCurrentSession(chat.id)}
            />
          )}
          {book && (
            <Row
              icon={IconBook2}
              name={book.title}
              words={t('{{percent}}% read', { percent: Math.round(book.progress * 100) }) ?? ''}
              when={when(book.openedAt)}
              onOpen={() => void navigate({ to: '/books', search: { open: book.path } })}
            />
          )}
          {note && (
            <Row
              icon={IconNote}
              name={noteTitle(note.text)}
              when={when(note.updatedAt ?? note.createdAt)}
              onOpen={() => void navigate({ to: '/notes', search: { open: note.id } })}
            />
          )}
        </Section>
      )}
      {next && (
        <Text size="sm" c="chatbox-tertiary">
          {t('Next: {{name}}, {{when}}', { name: displayName(next.name), when: when(next.nextRunAt) })}
        </Text>
      )}
    </>
  )
}

const RunRow: FC<{ task: ReturnType<typeof unseenRuns>[number]; when: string; onSeen: () => void }> = ({
  task,
  when,
  onSeen,
}) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { status, sessionId, error, at } = task.lastRun
  const failed = status === 'error'
  const words = useLastWords(failed ? undefined : sessionId, at)
  return (
    <Row
      icon={failed ? IconAlertCircle : IconCalendarClock}
      error={failed}
      name={displayName(task.name)}
      when={when}
      onOpen={() => {
        onSeen()
        if (sessionId) switchCurrentSession(sessionId)
        else void navigate({ to: '/tasks' })
      }}
      more={
        failed ? (
          <Text size="sm" c="chatbox-error" pb={6} className="break-words" lineClamp={2}>
            {error || t('It did not work.')}{' '}
            <UnstyledButton
              onClick={async () => {
                if (await runTaskNow(task.id)) onSeen()
                else toastActions.add(t('Another task is running. Try again when it is done.'), 4000)
              }}
            >
              <Text span size="sm" c="chatbox-brand">
                {t('Retry')}
              </Text>
            </UnstyledButton>
          </Text>
        ) : (
          words && (
            <Text size="sm" c="chatbox-secondary" pb={6} lineClamp={2}>
              {words}
            </Text>
          )
        )
      }
    />
  )
}

const ICONS: Record<TaggedItem['kind'], TablerIcon> = {
  chat: IconMessage,
  note: IconNote,
  file: IconFileText,
  task: IconCalendarClock,
  base: IconVocabulary,
}

/** All that has the tag, each kind in a list of its own */
const Tagged: FC<{ items: TaggedItem[] }> = ({ items }) => {
  const { t } = useTranslation()
  const { chats, texts, others } = byKind(items)
  if (items.length === 0) {
    return (
      <Text size="sm" c="chatbox-tertiary">
        {t('Nothing has this tag any more.')}
      </Text>
    )
  }
  return (
    <Stack gap="lg">
      <TaggedList name={t('Chats')} items={chats} />
      <TaggedList name={t('Fragments and files')} items={texts} />
      <TaggedList name={t('Tasks and knowledge bases')} items={others} />
    </Stack>
  )
}

const TaggedList: FC<{ name: string; items: TaggedItem[] }> = ({ name, items }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const when = useWhen()
  const setNotesSource = useUIStore((s) => s.setNotesSource)
  const [all, setAll] = useState(false)
  if (items.length === 0) return null
  const open = (item: TaggedItem) => {
    if (item.kind === 'chat') switchCurrentSession(item.id)
    else if (item.kind === 'task') void navigate({ to: '/tasks' })
    else if (item.kind === 'base') navigateToSettings('/knowledge-base')
    else {
      setNotesSource(item.kind === 'file' ? 'folder' : 'rebox')
      void navigate({ to: '/notes', search: { open: item.id } })
    }
  }
  return (
    <Section name={name}>
      {(all ? items : items.slice(0, ITEMS_SHOWN)).map((item) => {
        const main = item.kind === 'chat' && item.main
        return (
          <Row
            key={`${item.kind}-${item.id}`}
            icon={main ? IconPin : ICONS[item.kind]}
            name={item.title}
            words={main ? (t('main chat') ?? '') : undefined}
            when={item.at === null ? undefined : when(item.at)}
            onOpen={() => open(item)}
          />
        )
      })}
      {items.length > ITEMS_SHOWN && !all && (
        <UnstyledButton py={6} onClick={() => setAll(true)}>
          <Text size="sm" c="chatbox-tertiary" className="hover:underline">
            {t('{{n}} more', { n: items.length - ITEMS_SHOWN })}
          </Text>
        </UnstyledButton>
      )}
    </Section>
  )
}
