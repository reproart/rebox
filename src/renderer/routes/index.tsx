import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Avatar, Box, Button, Divider, Flex, ScrollArea, Space, Stack, Text } from '@mantine/core'
import type { ThinkingLevel } from '@shared/models/thinking'
import { cleanSkills, type Skill } from '@shared/skills'
import { cleanStarter, fillTemplate } from '@shared/starter'
import { projectPrompt, withSystemText } from '@shared/projects'
import { withTags } from '@shared/tags'
import type { CopilotDetail, CopilotProfile, ImageSource, Session } from '@shared/types'
import { IconBook2, IconChevronLeft, IconChevronRight, IconMessageCircle2Filled, IconX } from '@tabler/icons-react'
import { createFileRoute, useRouterState } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import clsx from 'clsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { v4 as uuidv4 } from 'uuid'
import { z } from 'zod'
import { MessageLayoutSelector } from '@/components/common/MessageLayoutPreview'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { WelcomeCard } from '@/components/common/WelcomeCard'
import { ImageInStorage } from '@/components/Image'
import InputBox, { type InputBoxPayload } from '@/components/InputBox/InputBox'
import HomepageIcon from '@/components/icons/HomepageIcon'
import { HomeScreen } from '@/components/home/HomeScreen'
import { NewChatLine } from '@/components/home/NewChatLine'
import Page from '@/components/layout/Page'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useMyCopilots, useRemoteCopilotsByCursor } from '@/hooks/useCopilots'
import { useProjects } from '@/hooks/useProjects'
import { useProviders } from '@/hooks/useProviders'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { useZimLibrary } from '@/hooks/zim'
import { navigateToSettings } from '@/modals/Settings'
import { applyProfileToSettings, usableProfile } from '@/packages/copilot-profile'
import * as remote from '@/packages/remote'
import { router } from '@/router'
import { createSession as createSessionStore } from '@/stores/chatStore'
import { submitNewUserMessage, switchCurrentSession } from '@/stores/sessionActions'
import { initEmptyChatSession } from '@/stores/sessionHelpers'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'
import { getHomeWelcomeCardMode } from '@/utils/homeWelcomeCard'

export const Route = createFileRoute('/')({
  component: Index,
  validateSearch: zodValidator(
    z.object({
      copilotId: z.string().optional(),
      copilot: z.string().optional(),
      settings: z.string().optional(),
      // the start screen (a click on the app's name), and the tag chosen there
      home: z.boolean().optional(),
      tag: z.string().optional(),
    })
  ),
})

/** The skills to keep in a chat started from a copilot; undefined when it has none */
function skillsOf(skills: Skill[] | undefined): Skill[] | undefined {
  const clean = cleanSkills(skills)
  return clean.length > 0 ? clean : undefined
}

function Index() {
  const { t } = useTranslation()
  const { home, tag } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { projects } = useProjects()
  const project = home && tag ? projects.find((p) => p.tag === tag) : undefined
  const isSmallScreen = useIsSmallScreen()
  const messageLayout = useSettingsStore((s) => s.messageLayout)
  const [tempMessageLayout, setTempMessageLayout] = useState<'left' | 'bubble' | undefined>(undefined)

  const setSettings = useSettingsStore((s) => s.setSettings)
  const newSessionState = useUIStore((s) => s.newSessionState)
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const setSessionKnowledgeBases = useUIStore((s) => s.setSessionKnowledgeBases)
  const setSessionZimBooks = useUIStore((s) => s.setSessionZimBooks)
  const showCopilotsInNewSession = useUIStore((s) => s.showCopilotsInNewSession)
  const widthFull = useUIStore((s) => s.widthFull)
  const sessionWebBrowsingMap = useUIStore((s) => s.sessionWebBrowsingMap)
  const setSessionWebBrowsing = useUIStore((s) => s.setSessionWebBrowsing)
  const clearSessionWebBrowsing = useUIStore((s) => s.clearSessionWebBrowsing)
  const [session, setSession] = useState<Session>({
    id: 'new',
    ...initEmptyChatSession(),
  })

  const { providers } = useProviders()
  const welcomeCardMode = useMemo(() => getHomeWelcomeCardMode({ providerCount: providers.length }), [providers.length])

  const selectedModel = useMemo(() => {
    if (session.settings?.provider && session.settings?.modelId) {
      return {
        provider: session.settings.provider,
        modelId: session.settings.modelId,
      }
    }
  }, [session.settings?.provider, session.settings?.modelId])

  const { copilots: myCopilots } = useMyCopilots()
  const { copilots: remoteCopilots } = useRemoteCopilotsByCursor({ limit: 10 })
  const selectedCopilotId = useMemo(() => session?.copilotId, [session?.copilotId])
  const selectedCopilot = useMemo(
    () => myCopilots.find((c) => c.id === selectedCopilotId) || remoteCopilots.find((c) => c.id === selectedCopilotId),
    [myCopilots, remoteCopilots, selectedCopilotId]
  )
  useEffect(() => {
    setSession((old) => ({
      ...old,
      assistantAvatarKey:
        selectedCopilot?.avatar?.type === 'storage-key' ? selectedCopilot.avatar.storageKey : undefined,
      picUrl: selectedCopilot?.avatar?.type === 'url' ? selectedCopilot.avatar.url : selectedCopilot?.picUrl,
      backgroundImage: selectedCopilot?.backgroundImage,
      // the copilot's skills as they are now: the chat keeps them (see shared/skills.ts)
      skills: skillsOf(selectedCopilot?.skills),
      starter: cleanStarter(selectedCopilot?.starter),
      name: selectedCopilot?.name || 'Untitled',
      messages: selectedCopilot
        ? [
            {
              id: uuidv4(),
              role: 'system',
              contentParts: [
                {
                  type: 'text',
                  text: selectedCopilot.prompt,
                },
              ],
            },
          ]
        : initEmptyChatSession().messages,
    }))
  }, [selectedCopilot])

  // What the copilot's profile sets for the new chat: model and the like in the session's settings, the knowledge
  // bases, library books and web search in what the new-chat screen carries over (see handleSubmit). The
  // profile of the copilot chosen before is taken back first.
  const { data: knowledgeBases } = useKnowledgeBases()
  const { status: zimStatus } = useZimLibrary()
  const appliedProfile = useRef<CopilotProfile | undefined>(undefined)
  const knowledgeBasesKnown = knowledgeBases !== undefined
  const zimKnown = zimStatus !== null
  // biome-ignore lint/correctness/useExhaustiveDependencies: the profile is applied when the copilot changes (or what exists becomes known), not on every refetch
  useEffect(() => {
    const profile = usableProfile(selectedCopilot?.profile, {
      knowledgeBases: knowledgeBases?.map((kb) => ({ id: kb.id, name: kb.name })),
      zimBookIds: zimStatus?.books.map((b) => b.id),
    })
    const before = appliedProfile.current
    setSession((old) => ({ ...old, settings: applyProfileToSettings(old.settings, profile, before) }))
    setNewSessionState((prev) => {
      const next = { ...prev }
      if (profile?.knowledgeBases?.length) next.knowledgeBases = profile.knowledgeBases
      else if (before?.knowledgeBases?.length) next.knowledgeBases = undefined
      if (profile?.zimBooks?.length) next.zimBooks = profile.zimBooks
      else if (before?.zimBooks?.length) next.zimBooks = undefined
      return next
    })
    if (profile?.webBrowsing !== undefined) setSessionWebBrowsing('new', profile.webBrowsing)
    else if (before?.webBrowsing !== undefined) clearSessionWebBrowsing('new')
    appliedProfile.current = profile
  }, [selectedCopilot?.id, selectedCopilot?.updatedAt, knowledgeBasesKnown, zimKnown])

  // the copilot's template for the first message goes into the input, the first field selected
  const starterPrefill = useMemo(() => {
    const template = session.starter?.template
    if (!template) return null
    return { key: `${session.copilotId ?? ''}:${template}`, ...fillTemplate(template) }
  }, [session.starter?.template, session.copilotId])

  const routerState = useRouterState()
  useEffect(() => {
    const { copilotId, copilot } = routerState.location.search
    if (copilot) {
      let c: CopilotDetail | null = null
      try {
        c = JSON.parse(copilot) as CopilotDetail
      } catch (_e) {
        return
      }

      setSession((old) => ({
        ...old,
        copilotId: c.id,
        assistantAvatarKey: c.avatar?.type === 'storage-key' ? c.avatar.storageKey : undefined,
        picUrl: c.avatar?.type === 'url' ? c.avatar.url : c.picUrl,
        backgroundImage: c.backgroundImage,
        skills: skillsOf(c.skills),
        starter: cleanStarter(c.starter),
        name: c.name || 'Untitled',
        messages: [
          {
            id: uuidv4(),
            role: 'system',
            contentParts: [
              {
                type: 'text',
                text: c.prompt,
              },
            ],
          },
        ],
      }))
    } else if (copilotId) {
      setSession((old) => ({ ...old, copilotId }))
    }
  }, [routerState.location.search])

  const handleSubmit = useCallback(
    async ({ constructedMessage, needGenerating = true, onUserMessageReady }: InputBoxPayload) => {
      const newSession = await createSessionStore({
        // a chat begun among the things of a tag gets it; the title made later keeps it (see naming.ts)
        name: home && tag ? withTags(session.name, [tag]) : session.name,
        type: 'chat',
        assistantAvatarKey: session.assistantAvatarKey,
        picUrl: session.picUrl,
        backgroundImage: session.backgroundImage,
        // ...and the project's own words, if the tag is one
        messages: project ? withSystemText(session.messages, projectPrompt(project)) : session.messages,
        copilotId: session.copilotId,
        skills: session.skills,
        starter: session.starter,
        settings: session.settings,
        // a book the chat is about ("Ask about this book")
        ...(newSessionState.book ? { book: newSessionState.book } : {}),
      })

      if (session.copilotId) {
        void remote
          .recordCopilotUsage({ id: session.copilotId, action: 'create_session' })
          .catch((error) => console.warn('[recordCopilotUsage] failed', error))
      }

      // Transfer knowledge base and ZIM books from newSessionState to the actual session
      if (newSessionState.knowledgeBases?.length || newSessionState.zimBooks?.length) {
        if (newSessionState.knowledgeBases?.length)
          setSessionKnowledgeBases(newSession.id, newSessionState.knowledgeBases)
        if (newSessionState.zimBooks?.length) setSessionZimBooks(newSession.id, newSessionState.zimBooks)
        // Clear newSessionState after transfer
        setNewSessionState({})
      }
      if (newSessionState.book) setNewSessionState((prev) => ({ ...prev, book: undefined }))

      // Transfer web browsing setting from "new" session to the actual session
      const newSessionWebBrowsing = sessionWebBrowsingMap['new']
      if (newSessionWebBrowsing !== undefined) {
        setSessionWebBrowsing(newSession.id, newSessionWebBrowsing)
        clearSessionWebBrowsing('new')
      }

      switchCurrentSession(newSession.id)
      localStorage.removeItem('new-chat')

      void submitNewUserMessage(newSession.id, {
        newUserMsg: constructedMessage,
        needGenerating,
        onUserMessageReady,
      })
    },
    [
      session,
      setSessionKnowledgeBases,
      setSessionZimBooks,
      newSessionState.knowledgeBases,
      newSessionState.zimBooks,
      setNewSessionState,
      sessionWebBrowsingMap,
      setSessionWebBrowsing,
      clearSessionWebBrowsing,
      home,
      tag,
      project,
    ]
  )

  const onSelectModel = useCallback((p: string, m: string) => {
    setSession((old) => ({
      ...old,
      settings: {
        ...(old.settings || {}),
        provider: p,
        modelId: m,
      },
    }))
  }, [])

  // the last chosen level is also the default for new chats
  const defaultThinkingLevel = useSettingsStore((s) => s.thinkingLevel)
  const onThinkingLevelChange = useCallback(
    (thinkingLevel: ThinkingLevel) => {
      setSession((old) => ({ ...old, settings: { ...(old.settings || {}), thinkingLevel } }))
      setSettings({ thinkingLevel })
    },
    [setSettings]
  )

  const onClickSessionSettings = useCallback(async () => {
    const res: Session = await NiceModal.show('session-settings', {
      session,
      disableAutoSave: true,
    })
    if (res) {
      setSession((old) => ({
        ...old,
        ...res,
      }))
    }
    return true
  }, [session])

  const greeting = (hint?: string | null) => (
    <Stack align="center" justify="center" gap="sm" flex={1}>
      <HomepageIcon className="h-8" />
      <Text fw="600" size={isSmallScreen ? 'sm' : 'md'}>
        {t('What can I help you with today?')}
      </Text>
      {hint && (
        <Text size="sm" c="chatbox-tertiary" ta="center">
          {hint}
        </Text>
      )}
    </Stack>
  )

  return (
    <Page title="">
      <div className="p-0 flex flex-col h-full">
        {home && messageLayout && welcomeCardMode === 'none' ? (
          <HomeScreen
            tag={tag}
            onTag={(next) => void navigate({ search: { home: true, tag: next }, replace: true })}
            empty={greeting(t('The results of your tasks and what you were busy with will be here.'))}
          />
        ) : messageLayout || welcomeCardMode !== 'none' ? (
          greeting()
        ) : (
          <Stack align="center" justify="center" gap="sm" flex={1} p="sm">
            <Stack
              align="center"
              justify="center"
              gap="lg"
              w={isSmallScreen ? '100%' : '80%'}
              maw={386}
              p="xl"
              className="border border-solid border-chatbox-border-primary rounded-lg relative"
            >
              <div className="absolute top-0 right-0">
                <ActionIcon
                  variant="transparent"
                  color="chatbox-tertiary"
                  m={10}
                  onClick={() => setSettings({ messageLayout: 'left' })}
                >
                  <ScalableIcon icon={IconX} size={20} className="text-chatbox-tint-tertiary" />
                </ActionIcon>
              </div>
              <Text size="md" fw="600">
                {t('Message Layout')}
              </Text>
              <Stack gap="sm">
                <MessageLayoutSelector
                  w="100%"
                  size="sm"
                  value={tempMessageLayout || 'left'}
                  onValueChange={(val) => setTempMessageLayout(val)}
                />

                <Text size="xs" c="chatbox-secondary">
                  {t('You can change this setting later in Settings → ')}
                  <a className="cursor-pointer !text-chatbox-tint-brand" onClick={() => navigateToSettings('chat')}>
                    {t('Conversation Settings')}
                  </a>
                </Text>
              </Stack>

              <Button
                variant="filled"
                size="md"
                className="w-full"
                onClick={() => setSettings({ messageLayout: tempMessageLayout || 'left' })}
              >
                {t('Save')}
              </Button>
            </Stack>
          </Stack>
        )}

        {welcomeCardMode !== 'none' && (
          <Box px="sm">
            <WelcomeCard
              mode={welcomeCardMode}
              className={clsx('mb-md', widthFull ? 'w-full' : 'w-full max-w-narrow mx-auto')}
            />
          </Box>
        )}

        <Stack gap="sm">
          {newSessionState.book && (
            <Box px="md">
              <Flex
                align="center"
                gap={6}
                className={widthFull ? 'w-full' : 'w-full max-w-narrow mx-auto'}
                data-testid="new-chat-book"
              >
                <ScalableIcon icon={IconBook2} size={16} className="text-chatbox-tint-secondary" />
                <Text size="sm" c="chatbox-secondary" className="min-w-0" truncate title={newSessionState.book.path}>
                  {t('A chat about the book "{{title}}": the model can look in it.', {
                    title: newSessionState.book.title,
                  })}
                </Text>
                <ActionIcon
                  size={22}
                  variant="subtle"
                  c="chatbox-tertiary"
                  aria-label={t('Detach the book') ?? ''}
                  onClick={() => setNewSessionState((prev) => ({ ...prev, book: undefined }))}
                >
                  <ScalableIcon icon={IconX} size={14} />
                </ActionIcon>
              </Flex>
            </Box>
          )}
          {session.copilotId ? (
            <Box px="md">
              <Stack gap="sm" className={widthFull ? 'w-full' : 'w-full max-w-narrow mx-auto'}>
                <Flex align="center" gap="sm">
                  <CopilotItem
                    name={session.name}
                    avatar={
                      session.assistantAvatarKey
                        ? { type: 'storage-key', storageKey: session.assistantAvatarKey }
                        : undefined
                    }
                    picUrl={session.picUrl}
                    selected
                    onClick={() => onClickSessionSettings?.()}
                  />
                  <ActionIcon
                    size={32}
                    radius={16}
                    c="chatbox-tertiary"
                    bg="#F1F3F5"
                    onClick={() => setSession((old) => ({ ...old, copilotId: undefined }))}
                  >
                    <ScalableIcon icon={IconX} size={24} />
                  </ActionIcon>
                </Flex>

                <Text c="chatbox-secondary" className="line-clamp-5 whitespace-pre-wrap">
                  {/* the copilot's greeting, or else its prompt */}
                  {session.starter?.greeting ||
                    session.messages[0]?.contentParts
                      ?.map((part) => (part.type === 'text' ? part.text : ''))
                      .join('') ||
                    ''}
                </Text>
              </Stack>
            </Box>
          ) : (
            showCopilotsInNewSession && (
              <CopilotPicker onSelect={(copilot) => setSession((old) => ({ ...old, copilotId: copilot?.id }))} />
            )
          )}

          {home && tag && (
            <Box px="md">
              <NewChatLine
                tag={tag}
                project={project}
                className={widthFull ? 'w-full' : 'w-full max-w-narrow mx-auto'}
              />
            </Box>
          )}

          <InputBox
            sessionType="chat"
            sessionId="new"
            model={selectedModel}
            // fullWidth
            onSelectModel={onSelectModel}
            thinkingLevel={session.settings?.thinkingLevel ?? defaultThinkingLevel}
            onThinkingLevelChange={onThinkingLevelChange}
            onClickSessionSettings={onClickSessionSettings}
            onSubmit={handleSubmit}
            starter={session.starter}
            starterPrefill={starterPrefill}
          />
        </Stack>
      </div>
    </Page>
  )
}

const MAX_COPILOTS_TO_SHOW = 10

const CopilotPicker = ({ selectedId, onSelect }: { selectedId?: string; onSelect?(copilot?: CopilotDetail): void }) => {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const widthFull = useUIStore((s) => s.widthFull)
  const { copilots: myCopilots } = useMyCopilots()
  const { copilots: remoteCopilots } = useRemoteCopilotsByCursor()

  const copilots = useMemo(
    () =>
      myCopilots.length >= MAX_COPILOTS_TO_SHOW
        ? myCopilots
        : [
            ...myCopilots,
            ...(myCopilots.length && remoteCopilots.length ? [undefined] : []),
            ...remoteCopilots
              .filter((c) => !myCopilots.map((mc) => mc.id).includes(c.id))
              .slice(0, MAX_COPILOTS_TO_SHOW - myCopilots.length - 1),
          ],
    [myCopilots, remoteCopilots]
  )

  const showMoreButton = useMemo(
    () => copilots.length < myCopilots.length + remoteCopilots.length,
    [copilots.length, myCopilots.length, remoteCopilots.length]
  )

  const viewportRef = useRef<HTMLDivElement>(null)
  const [scrollPosition, onScrollPositionChange] = useState({ x: 0, y: 0 })

  if (!copilots.length) {
    return null
  }

  return (
    <Box px="md">
      <Stack gap="xs" className={widthFull ? 'w-full' : 'w-full max-w-narrow mx-auto'}>
        <Flex align="center" justify="space-between">
          <Text size="xxs" c="chatbox-tertiary">
            {t('My Copilots').toUpperCase()}
          </Text>

          {!isSmallScreen && (
            <Flex align="center" gap="sm">
              <ActionIcon
                variant="transparent"
                color="chatbox-tertiary"
                // onClick={() => setPage((p) => Math.max(p - 1, 0))}
                onClick={() => {
                  if (viewportRef.current) {
                    // const scrollWidth = viewportRef.current.scrollWidth
                    const clientWidth = viewportRef.current.clientWidth
                    const newScrollPosition = Math.max(scrollPosition.x - clientWidth, 0)
                    viewportRef.current.scrollTo({ left: newScrollPosition, behavior: 'smooth' })
                    onScrollPositionChange({ x: newScrollPosition, y: 0 })
                  }
                }}
              >
                <ScalableIcon icon={IconChevronLeft} />
              </ActionIcon>
              <ActionIcon
                variant="transparent"
                color="chatbox-tertiary"
                // onClick={() => setPage((p) => p + 1)}
                onClick={() => {
                  if (viewportRef.current) {
                    const scrollWidth = viewportRef.current.scrollWidth
                    const clientWidth = viewportRef.current.clientWidth
                    const newScrollPosition = Math.min(scrollPosition.x + clientWidth, scrollWidth - clientWidth)
                    viewportRef.current.scrollTo({ left: newScrollPosition, behavior: 'smooth' })
                    onScrollPositionChange({ x: newScrollPosition, y: 0 })
                  }
                }}
              >
                <ScalableIcon icon={IconChevronRight} />
              </ActionIcon>
            </Flex>
          )}
        </Flex>

        <ScrollArea
          type={isSmallScreen ? 'never' : 'scroll'}
          mx="-md"
          scrollbars="x"
          offsetScrollbars="x"
          viewportRef={viewportRef}
          onScrollPositionChange={onScrollPositionChange}
          className="copilot-picker-scroll-area"
        >
          {scrollPosition.x > 8 && !isSmallScreen && (
            <div className="absolute top-0 left-0 w-8 h-full bg-gradient-to-r from-chatbox-background-primary to-transparent"></div>
          )}
          {!isSmallScreen && (
            <div className="absolute top-0 right-0 w-8 h-full bg-gradient-to-l from-chatbox-background-primary to-transparent"></div>
          )}
          <Flex wrap="nowrap" gap="xs">
            <Space w="xs" />
            {copilots.map((copilot) =>
              copilot ? (
                <CopilotItem
                  key={copilot.id}
                  name={copilot.name}
                  avatar={copilot.avatar}
                  picUrl={copilot.picUrl}
                  selected={selectedId === copilot.id}
                  onClick={() => {
                    onSelect?.(copilot)
                  }}
                />
              ) : (
                <Divider key="divider" orientation="vertical" my="xs" mx="xxs" />
              )
            )}
            {showMoreButton && (
              <CopilotItem
                name={t('View All Copilots')}
                noAvatar={true}
                selected={false}
                onClick={() =>
                  router.navigate({
                    to: '/copilots',
                  })
                }
              />
            )}
            <Space w="xs" />
          </Flex>
        </ScrollArea>
      </Stack>
    </Box>
  )
}

const CopilotItem = ({
  name,
  avatar,
  picUrl,
  selected,
  onClick,
  noAvatar = false,
}: {
  name: string
  avatar?: ImageSource
  picUrl?: string
  selected?: boolean
  onClick?(): void
  noAvatar?: boolean
}) => {
  const isSmallScreen = useIsSmallScreen()
  return (
    <Flex
      align="center"
      gap={isSmallScreen ? 'xxs' : 'xs'}
      py="xs"
      px={isSmallScreen ? 'xs' : 'md'}
      bd={selected ? 'none' : '1px solid var(--chatbox-border-primary)'}
      bg={selected ? 'var(--chatbox-background-brand-secondary)' : 'transparent'}
      className={clsx(
        'max-w-[75vw] sm:max-w-[50vw] cursor-pointer shrink-0 shadow-[0px_2px_12px_0px_rgba(0,0,0,0.04)]',
        isSmallScreen ? 'rounded-full' : 'rounded-md'
      )}
      onClick={onClick}
    >
      {!noAvatar &&
        (avatar?.type === 'storage-key' || avatar?.type === 'url' || picUrl ? (
          <Avatar
            src={avatar?.type === 'storage-key' ? '' : avatar?.url || picUrl}
            alt={name}
            size={isSmallScreen ? 20 : 24}
            radius="xl"
            className="flex-shrink-0 border border-solid border-chatbox-border-primary"
          >
            {avatar?.type === 'storage-key' ? (
              <ImageInStorage storageKey={avatar.storageKey} className="object-cover object-center w-full h-full" />
            ) : (
              name?.charAt(0)?.toUpperCase()
            )}
          </Avatar>
        ) : (
          <Stack
            w={isSmallScreen ? 20 : 24}
            h={isSmallScreen ? 20 : 24}
            align="center"
            justify="center"
            className="flex-shrink-0 rounded-full bg-chatbox-background-brand-secondary"
          >
            <ScalableIcon icon={IconMessageCircle2Filled} size={24} className="text-chatbox-tint-brand" />
          </Stack>
        ))}
      <Text fw="600" c={selected ? 'chatbox-brand' : 'chatbox-primary'} lineClamp={1}>
        {name}
      </Text>
    </Flex>
  )
}
