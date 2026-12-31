import NiceModal from '@ebay/nice-modal-react'
import { Box, Button } from '@mantine/core'
import type { ThinkingLevel } from '@shared/models/thinking'
import type { Message, ModelProvider } from '@shared/types'
import { cancelUnfinishedToolCalls } from '@shared/utils/message'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { ChatFindBar } from '@/components/chat/ChatFindBar'
import MessageList, { type MessageListRef } from '@/components/chat/MessageList'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { WelcomeCard } from '@/components/common/WelcomeCard'
import InputBox from '@/components/InputBox/InputBox'
import { InputBoxFold } from '@/components/InputBox/InputBoxFold'
import Header from '@/components/layout/Header'
import Page from '@/components/layout/Page'
import { ArtifactPanel } from '@/components/session/ArtifactPanel'
import { SourcePanel } from '@/components/sources/SourcePanel'
import { SelectionSearchPanel } from '@/components/session/SelectionSearchPanel'
import ThreadHistoryDrawer from '@/components/session/ThreadHistoryDrawer'
import { useProviders } from '@/hooks/useProviders'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { useChatRunsSeen } from '@/hooks/useSeenRuns'
import { defaultSessionsForCN, defaultSessionsForEN } from '@/packages/initial_data'
import * as remote from '@/packages/remote'
import { updateSession as updateSessionStore, useSession } from '@/stores/chatStore'
import { useArtifactPanel } from '@/stores/artifactPanelStore'
import { useOpeningSessionDone } from '@/stores/session/openingSession'
import { lastUsedModelStore } from '@/stores/lastUsedModelStore'
import * as scrollActions from '@/stores/scrollActions'
import { modifyMessage, removeCurrentThread, startNewThread, submitNewUserMessage } from '@/stores/sessionActions'
import { getAllMessageList } from '@/stores/sessionHelpers'
import { useSettingsStore } from '@/stores/settingsStore'
import { uiStore, useUIStore } from '@/stores/uiStore'
import { getHomeWelcomeCardMode } from '@/utils/homeWelcomeCard'

export const Route = createFileRoute('/session/$sessionId')({
  component: RouteComponent,
})

const builtInTemplateSessionIds = new Set(
  [...defaultSessionsForEN, ...defaultSessionsForCN].map((session) => session.id)
)

function RouteComponent() {
  const { t } = useTranslation()
  const { sessionId: currentSessionId } = Route.useParams()
  const navigate = useNavigate()
  const { session: currentSession, isFetching } = useSession(currentSessionId)
  const { providers } = useProviders()
  const widthFull = useUIStore((s) => s.widthFull)
  const setLastUsedChatModel = useStore(lastUsedModelStore, (state) => state.setChatModel)
  const setLastUsedPictureModel = useStore(lastUsedModelStore, (state) => state.setPictureModel)
  const welcomeCardMode = useMemo(() => getHomeWelcomeCardMode({ providerCount: providers.length }), [providers.length])

  const currentMessageList = useMemo(() => (currentSession ? getAllMessageList(currentSession) : []), [currentSession])
  const shouldShowTemplateWelcomeCard = useMemo(
    () => Boolean(currentSession && builtInTemplateSessionIds.has(currentSession.id) && welcomeCardMode !== 'none'),
    [currentSession, welcomeCardMode]
  )
  const lastGeneratingMessage = useMemo(
    () => currentMessageList.find((m: Message) => m.generating),
    [currentMessageList]
  )

  const isSmallScreen = useIsSmallScreen()
  const messageListRef = useRef<MessageListRef>(null)
  const panel = useArtifactPanel()
  const artifacts = currentSession?.artifacts
  const showArtifacts = panel.open && panel.sessionId === currentSessionId && !!artifacts?.length

  // the spinner on this chat's row (set when it was clicked in the list) goes once the chat is drawn
  useOpeningSessionDone(currentSessionId, !!currentSession && currentSession.id === currentSessionId)

  useChatRunsSeen(currentSessionId)

  // the search panel beside a selection belongs to the chat it was opened in
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chat's id is the trigger
  useEffect(() => {
    uiStore.getState().closeSelectionSearch()
    uiStore.getState().closeSource()
    // so does the search in it; one that was opened together with the chat stays
    const { chatFind, closeChatFind } = uiStore.getState()
    if (chatFind && chatFind.sessionId !== currentSessionId) closeChatFind()
  }, [currentSessionId])

  // the reading mode (the input box folded away, see InputBoxFold) belongs to the chat being read: another chat, or
  // leaving the chats, brings the box back
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chat's id is the trigger
  useEffect(() => {
    const ui = uiStore.getState()
    if (ui.inputCollapsed) ui.setInputCollapsed(false)
    return () => {
      uiStore.getState().setInputCollapsed(false)
    }
  }, [currentSessionId])

  const goHome = useCallback(() => {
    navigate({ to: '/', replace: true })
  }, [navigate])

  useEffect(() => {
    setTimeout(() => {
      // a chat opened from the search is shown at what was found
      if (uiStore.getState().chatFind || scrollActions.isJumping()) return
      scrollActions.scrollToBottom('auto') // 每次启动时自动滚动到底部
    }, 200)
  }, [])

  // currentSession变化时（包括session settings变化），存下当前的settings作为新Session的默认值
  useEffect(() => {
    if (currentSession) {
      if (currentSession.type === 'chat' && currentSession.settings) {
        const { provider, modelId } = currentSession.settings
        if (provider && modelId) {
          setLastUsedChatModel(provider, modelId)
        }
      }
      if (currentSession.type === 'picture' && currentSession.settings) {
        const { provider, modelId } = currentSession.settings
        if (provider && modelId) {
          setLastUsedPictureModel(provider, modelId)
        }
      }
    }
  }, [currentSession?.settings, currentSession?.type, currentSession, setLastUsedChatModel, setLastUsedPictureModel])

  const onSelectModel = useCallback(
    (provider: ModelProvider, modelId: string) => {
      if (!currentSession) {
        return
      }
      void updateSessionStore(currentSession.id, {
        settings: {
          ...(currentSession.settings || {}),
          provider,
          modelId,
        },
      })
    },
    [currentSession]
  )

  // the last chosen level is also the default for new chats
  const defaultThinkingLevel = useSettingsStore((s) => s.thinkingLevel)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const onThinkingLevelChange = useCallback(
    (thinkingLevel: ThinkingLevel) => {
      if (!currentSession) return
      void updateSessionStore(currentSession.id, {
        settings: { ...(currentSession.settings || {}), thinkingLevel },
      })
      setSettings({ thinkingLevel })
    },
    [currentSession, setSettings]
  )

  const onStartNewThread = useCallback(() => {
    if (!currentSession) {
      return false
    }
    void startNewThread(currentSession.id)
    if (currentSession.copilotId) {
      void remote
        .recordCopilotUsage({ id: currentSession.copilotId, action: 'create_thread' })
        .catch((error) => console.warn('[recordCopilotUsage] failed', error))
    }
    return true
  }, [currentSession])

  const onRollbackThread = useCallback(() => {
    if (!currentSession) {
      return false
    }
    void removeCurrentThread(currentSession.id)
    return true
  }, [currentSession])

  const onSubmit = useCallback(
    async ({
      constructedMessage,
      needGenerating = true,
      onUserMessageReady,
    }: {
      constructedMessage: Message
      needGenerating?: boolean
      onUserMessageReady?: () => void
    }) => {
      messageListRef.current?.setIsNewMessage(true)

      if (!currentSession) {
        return
      }
      messageListRef.current?.scrollToBottom('instant')

      if (currentSession.copilotId) {
        void remote
          .recordCopilotUsage({ id: currentSession.copilotId, action: 'create_message' })
          .catch((error) => console.warn('[recordCopilotUsage] failed', error))
      }

      await submitNewUserMessage(currentSession.id, {
        newUserMsg: constructedMessage,
        needGenerating,
        onUserMessageReady,
      })
    },
    [currentSession]
  )

  const onClickSessionSettings = useCallback(() => {
    if (!currentSession) {
      return false
    }
    void NiceModal.show('session-settings', {
      session: currentSession,
    })
    return true
  }, [currentSession])

  const onStopGenerating = useCallback(() => {
    if (!currentSession) {
      return false
    }
    if (lastGeneratingMessage?.generating) {
      lastGeneratingMessage?.cancel?.()
      void modifyMessage(
        currentSession.id,
        {
          ...lastGeneratingMessage,
          contentParts: cancelUnfinishedToolCalls(lastGeneratingMessage.contentParts ?? []),
          generating: false,
        },
        true
      )
    }
    return true
  }, [currentSession, lastGeneratingMessage])

  const model = useMemo(() => {
    if (!currentSession?.settings?.modelId || !currentSession?.settings?.provider) {
      return undefined
    }
    return {
      provider: currentSession.settings.provider,
      modelId: currentSession.settings.modelId,
    }
  }, [currentSession?.settings?.provider, currentSession?.settings?.modelId])

  return currentSession ? (
    <div className="flex flex-col h-full">
      <Header session={currentSession} />
      <ChatFindBar session={currentSession} />

      <div className="flex flex-1 min-h-0">
        <div className="flex flex-col flex-1 min-w-0 min-h-0">
          {/* MessageList 设置 key，确保每个 session 对应新的 MessageList 实例 */}
          <MessageList ref={messageListRef} key={`message-list${currentSessionId}`} currentSession={currentSession} />

          <Box className="relative">
            {shouldShowTemplateWelcomeCard && (
              // absolute — taken out of flow, doesn't affect layout of siblings
              // bottom: '100%' — positioned right above the parent box's top edge (like a tooltip anchoring upward)
              <Box
                className="pointer-events-none absolute left-0 right-0 z-10"
                style={{ bottom: '100%' }}
                px="sm"
                mb="sm"
              >
                <Box className={widthFull ? 'w-full' : 'max-w-narrow mx-auto'}>
                  <WelcomeCard mode={welcomeCardMode} className="pointer-events-auto w-full" />
                </Box>
              </Box>
            )}

            {/* <ScrollButtons /> */}
            <InputBoxFold generating={!!lastGeneratingMessage} onStop={() => void onStopGenerating()}>
              <ErrorBoundary name="session-inputbox">
                <InputBox
                  key={`input-box${currentSession.id}`}
                  sessionId={currentSession.id}
                  sessionType={currentSession.type}
                  model={model}
                  onStartNewThread={onStartNewThread}
                  onRollbackThread={onRollbackThread}
                  onSelectModel={onSelectModel}
                  thinkingLevel={currentSession.settings?.thinkingLevel ?? defaultThinkingLevel}
                  onThinkingLevelChange={onThinkingLevelChange}
                  onClickSessionSettings={onClickSessionSettings}
                  generating={!!lastGeneratingMessage}
                  onSubmit={onSubmit}
                  onStopGenerating={onStopGenerating}
                  starter={currentSession.starter}
                />
              </ErrorBoundary>
            </InputBoxFold>
          </Box>
        </div>
        {showArtifacts && artifacts && <ArtifactPanel sessionId={currentSession.id} artifacts={artifacts} />}
        {!isSmallScreen && <SelectionSearchPanel />}
        <SourcePanel session={currentSession} />
      </div>
      <ThreadHistoryDrawer session={currentSession} />
    </div>
  ) : (
    !isFetching && (
      <Page title="">
        <div className="flex flex-1 flex-col items-center justify-center min-h-[60vh]">
          <div className="text-2xl font-semibold text-gray-700 mb-4">{t('Conversation not found')}</div>
          <Button variant="outline" onClick={goHome}>
            {t('Back to HomePage')}
          </Button>
        </div>
      </Page>
    )
  )
}
