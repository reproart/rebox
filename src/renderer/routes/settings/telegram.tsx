import {
  Alert,
  Badge,
  Button,
  Code,
  Group,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
} from '@mantine/core'
import { TELEGRAM_PROMPT_MAX, type TelegramStatus } from '@shared/telegram'
import { IconAlertTriangle, IconBrandTelegram, IconCopy } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTelegramStatus } from '@/packages/telegram/useTelegramStatus'
import * as chatStore from '@/stores/chatStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { add as addToast } from '@/stores/toastActions'

export const Route = createFileRoute('/settings/telegram')({
  component: RouteComponent,
})

const invoke = <T,>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

function useChats() {
  const [chats, setChats] = useState<{ value: string; label: string }[]>([])
  useEffect(() => {
    let alive = true
    void chatStore.listAllSessionsMeta().then((metas) => {
      if (!alive) return
      setChats(
        metas
          .filter((m) => m.type !== 'picture' && !m.hidden)
          .sort((a, b) => b.sortOrder - a.sortOrder)
          .map((m) => ({ value: m.id, label: m.name || 'Untitled' }))
      )
    })
    return () => {
      alive = false
    }
  }, [])
  return chats
}

const STATE_LABEL: Record<TelegramStatus['state'], string> = {
  off: 'Not connected',
  connecting: 'Connecting…',
  'waiting-pairing': 'Waiting for your Telegram account',
  connected: 'Connected',
  error: 'Problem',
}

export function RouteComponent() {
  const { t } = useTranslation()
  const status = useTelegramStatus()
  const chats = useChats()
  const networkOff = useSettingsStore((s) => s.backgroundNetwork) === false

  const [token, setToken] = useState('')
  const [chatId, setChatId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const selectedChat = chatId ?? status?.sessionId ?? chats[0]?.value ?? null
  const chatName = useCallback((id: string | null) => chats.find((c) => c.value === id)?.label, [chats])
  const active = status && status.state !== 'off'

  const connect = async () => {
    if (!selectedChat || !token.trim()) return
    setBusy(true)
    setError(undefined)
    const result = await invoke<{ ok: true; status: TelegramStatus } | { ok: false; error: string }>(
      'telegram:connect',
      {
        token,
        sessionId: selectedChat,
        sessionName: chatName(selectedChat),
      }
    )
    setBusy(false)
    if (result.ok) setToken('')
    else setError(result.error)
  }

  const pickChat = (id: string | null) => {
    setChatId(id)
    if (id && active) void invoke('telegram:options', { sessionId: id, sessionName: chatName(id) })
  }

  const dataChats = useMemo(() => chats, [chats])

  // the instructions for answers: edited here, saved when the field loses focus
  const [promptDraft, setPromptDraft] = useState('')
  const [promptDirty, setPromptDirty] = useState(false)
  const savedPrompt = status?.answerPrompt
  useEffect(() => {
    if (savedPrompt !== undefined && !promptDirty) setPromptDraft(savedPrompt)
  }, [savedPrompt, promptDirty])
  const savePrompt = () => {
    setPromptDirty(false)
    void invoke('telegram:options', { answerPrompt: promptDraft })
  }

  return (
    <Stack gap="lg" p="md">
      <Group gap="xs">
        <IconBrandTelegram size={22} />
        <Title order={5}>Telegram</Title>
        {active && (
          <Badge
            color={status.state === 'connected' ? 'green' : status.state === 'error' ? 'red' : 'blue'}
            variant="light"
          >
            {t(STATE_LABEL[status.state])}
          </Badge>
        )}
      </Group>

      <Text size="sm" c="chatbox-tertiary">
        {t(
          'Link a Telegram bot to one chat. What you write to the bot from your own Telegram account goes into that chat as if you typed it, and the answer comes back to Telegram. The chat stays one: you see everything on the computer too.'
        )}
      </Text>

      <Alert icon={<IconAlertTriangle size={16} />} color="yellow" variant="light">
        <Text size="sm">
          {t(
            'Messages and answers pass through Telegram servers; bot chats are not end-to-end encrypted. Rebox must be running on this computer: while its window is closed, messages wait up to an hour.'
          )}
        </Text>
      </Alert>

      {networkOff && (
        <Alert color="red" variant="light">
          <Text size="sm">
            {t(
              'Background network is off (Settings → General Settings → Work and network). The Telegram connector needs it.'
            )}
          </Text>
        </Alert>
      )}

      {!active && (
        <Stack gap="sm">
          <Text size="sm">
            {t(
              'Create a bot: in Telegram open @BotFather, send /newbot, and copy the token it gives you. Paste it here.'
            )}
          </Text>
          <PasswordInput
            label={t('Bot token')}
            placeholder="123456:ABC-DEF..."
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
            autoComplete="off"
          />
          <Select
            label={t('Chat to link')}
            data={dataChats}
            value={selectedChat}
            onChange={pickChat}
            searchable
            allowDeselect={false}
            nothingFoundMessage={t('Nothing found')}
            placeholder={t('Start a chat first, then link it here') as string}
          />
          {error && (
            <Text size="sm" c="red">
              {error}
            </Text>
          )}
          <Group>
            <Button onClick={connect} loading={busy} disabled={networkOff || !token.trim() || !selectedChat}>
              {t('Connect')}
            </Button>
          </Group>
        </Stack>
      )}

      {active && status && (
        <Stack gap="md">
          {status.bot && (
            <Text size="sm">
              {t('Bot')}: <Code>@{status.bot.username}</Code>
            </Text>
          )}

          {status.state === 'waiting-pairing' && status.pairingCode && (
            <Stack gap="xs">
              <Text size="sm">
                {t(
                  'Open the bot in Telegram and send it this code. The first account that sends it is linked; nobody else is answered.'
                )}
              </Text>
              <Group gap="sm">
                <Code fz="lg" fw={700}>
                  {status.pairingCode}
                </Code>
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconCopy size={14} />}
                  onClick={() => {
                    void navigator.clipboard.writeText(status.pairingCode ?? '')
                    addToast(t('Copied'))
                  }}
                >
                  {t('Copy')}
                </Button>
                {status.bot && (
                  <Button
                    size="xs"
                    variant="light"
                    component="a"
                    href={`https://t.me/${status.bot.username}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('Open the bot')}
                  </Button>
                )}
              </Group>
            </Stack>
          )}

          {status.user && (
            <Text size="sm">
              {t('Linked account')}: <b>{status.user.name}</b>
            </Text>
          )}

          {status.error && (
            <Text size="sm" c="red">
              {status.error}
            </Text>
          )}

          {status.pending > 0 && (
            <Text size="sm" c="chatbox-tertiary">
              {t('{{count}} message(s) wait for the window', { count: status.pending })}
            </Text>
          )}

          <Select
            label={t('Linked chat')}
            data={dataChats}
            value={status.sessionId ?? selectedChat}
            onChange={pickChat}
            searchable
            allowDeselect={false}
            nothingFoundMessage={t('Nothing found')}
          />

          <Switch
            label={t('Allow all tools for messages from Telegram')}
            description={t(
              'Off (recommended): messages from Telegram run without Shell and without changing files, only with tools that read. On: the same tools as in the chat on the computer, including Shell and file changes; anyone who gets into your Telegram account could use them.'
            )}
            checked={!status.restrictedTools}
            onChange={(e) => void invoke('telegram:options', { restrictedTools: !e.currentTarget.checked })}
          />
          <Switch
            label={t('Send answers to messages typed on the computer to Telegram too')}
            description={t('Off: only the answers to what you wrote from Telegram go there.')}
            checked={status.mirrorAll}
            onChange={(e) => void invoke('telegram:options', { mirrorAll: e.currentTarget.checked })}
          />

          <Stack gap={4}>
            <Textarea
              label={t('Instructions for answers to Telegram messages')}
              description={t(
                'Added to every message that comes from Telegram, and only to those. Telegram cannot draw Mermaid diagrams or formulas; say how long an answer should be in words or paragraphs, not tokens (a model cannot count them). Empty: no instructions.'
              )}
              value={promptDraft}
              onChange={(e) => {
                setPromptDirty(true)
                setPromptDraft(e.currentTarget.value.slice(0, TELEGRAM_PROMPT_MAX))
              }}
              onBlur={() => promptDirty && savePrompt()}
              autosize
              minRows={4}
              maxRows={12}
            />
            <Group justify="space-between">
              <Button
                size="xs"
                variant="subtle"
                onClick={() => {
                  setPromptDirty(false)
                  void invoke('telegram:options', { answerPrompt: null })
                }}
              >
                {t('Restore the default text')}
              </Button>
              <Text size="xs" c="chatbox-tertiary">
                {promptDraft.length} / {TELEGRAM_PROMPT_MAX}
              </Text>
            </Group>
          </Stack>

          <Group>
            {status.user && (
              <Button variant="light" onClick={() => void invoke('telegram:unpair')}>
                {t('Link another account')}
              </Button>
            )}
            <Button variant="light" color="red" onClick={() => void invoke('telegram:disconnect')}>
              {t('Disconnect')}
            </Button>
          </Group>
        </Stack>
      )}
    </Stack>
  )
}
