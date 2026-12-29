import { ActionIcon, Flex, Stack, Text, Tooltip } from '@mantine/core'
import type { ReactionInput } from '@shared/reactions'
import { displayName } from '@shared/tags'
import { IconPlus } from '@tabler/icons-react'
import { useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMyCopilots } from '@/hooks/useCopilots'
import { reactionsApi, useMqttStatus, useReactions } from '@/hooks/useReactions'
import { useAllSessionMeta } from '@/stores/chatStore'
import * as toastActions from '@/stores/toastActions'
import { MqttConnection } from './MqttConnection'
import { ReactionCard } from './ReactionCard'
import { ReactionEditor } from './ReactionEditor'

/** The "On events" tab of the Tasks page: the MQTT connection and the reactions (see shared/reactions.ts) */
export function ReactionsPanel(props: { telegramConnected: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { reactions, save, setEnabled, remove } = useReactions()
  const status = useMqttStatus()
  const { copilots } = useMyCopilots()
  const chats = useAllSessionMeta(true)
  const chatIds = useMemo(() => new Set((chats ?? []).map((c) => c.id)), [chats])
  const chatNames = useMemo(() => new Map((chats ?? []).map((c) => [c.id, displayName(c.name)])), [chats])
  const [editing, setEditing] = useState<string | null>(null)

  const onSave = async (input: ReactionInput): Promise<string | null> => {
    const result = await save(input, editing && editing !== 'new' ? editing : undefined)
    if (!result.ok) return result.error
    setEditing(null)
    return null
  }

  return (
    <Stack gap="sm">
      <MqttConnection status={status} />
      <Flex justify="space-between" align="center" gap="xs">
        <Text size="xs" c="chatbox-tertiary">
          {t(
            'Rebox reacts to messages while it is open: a script filters, the model explains, the result goes where you say.'
          )}
        </Text>
        <Tooltip label={t('New reaction')} withArrow openDelay={400}>
          <ActionIcon
            variant="light"
            size={36}
            aria-label={t('New reaction') ?? 'New reaction'}
            onClick={() => setEditing('new')}
          >
            <IconPlus size={18} />
          </ActionIcon>
        </Tooltip>
      </Flex>
      {editing === 'new' && (
        <ReactionEditor telegramConnected={props.telegramConnected} onSave={onSave} onCancel={() => setEditing(null)} />
      )}
      {reactions.length === 0 && editing !== 'new' && (
        <Text c="chatbox-tertiary" size="sm" ta="center" py="xl">
          {t(
            'No reactions yet. Press + to set one up, or ask the model in a chat: "when the kitchen is above 28 degrees, tell me in Telegram".'
          )}
        </Text>
      )}
      {reactions.map((r) =>
        editing === r.id ? (
          <ReactionEditor
            key={r.id}
            reaction={r}
            telegramConnected={props.telegramConnected}
            onSave={onSave}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <ReactionCard
            key={r.id}
            reaction={r}
            chatName={r.chatId ? (chatNames.get(r.chatId) ?? String(t('(chat deleted)'))) : undefined}
            copilotName={r.copilotId ? copilots.find((c) => c.id === r.copilotId)?.name : undefined}
            chatExists={!!r.lastRun?.sessionId && chatIds.has(r.lastRun.sessionId)}
            onOpenChat={() =>
              r.lastRun?.sessionId &&
              void navigate({ to: '/session/$sessionId', params: { sessionId: r.lastRun.sessionId } })
            }
            onToggle={(enabled) => void setEnabled(r.id, enabled)}
            onEdit={() => setEditing(r.id)}
            onDelete={() => void remove(r.id)}
            onResetState={() =>
              void reactionsApi
                .resetState(r.id)
                .then(() => toastActions.add(t('The scripts start from an empty state.'), 3000))
            }
          />
        )
      )}
    </Stack>
  )
}
