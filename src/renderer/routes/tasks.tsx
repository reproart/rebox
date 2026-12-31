import { ActionIcon, Divider, Flex, Stack, Tabs, Text, Tooltip } from '@mantine/core'
import { displayName } from '@shared/tags'
import type { TaskInput } from '@shared/tasks'
import { IconBolt, IconCalendarClock, IconPlus } from '@tabler/icons-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Page from '@/components/layout/Page'
import { ReactionsPanel } from '@/components/reactions/ReactionsPanel'
import { TaskCard } from '@/components/tasks/TaskCard'
import { TaskEditor } from '@/components/tasks/TaskEditor'
import { useMyCopilots } from '@/hooks/useCopilots'
import { useTasks } from '@/hooks/useTasks'
import { BackgroundSwitches } from '@/components/settings/BackgroundSwitches'
import { runTaskNow, useRunningTask } from '@/packages/tasks'
import { useTelegramStatus } from '@/packages/telegram/useTelegramStatus'
import { useAllSessionMeta } from '@/stores/chatStore'
import * as toastActions from '@/stores/toastActions'

export const Route = createFileRoute('/tasks')({
  component: TasksPage,
})

function TasksPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { tasks, add, update, setEnabled, remove } = useTasks()
  const { copilots } = useMyCopilots()
  const running = useRunningTask()
  const telegram = useTelegramStatus()
  const telegramConnected = telegram?.state === 'connected' && !!telegram.user
  const chats = useAllSessionMeta(true)
  const chatIds = useMemo(() => new Set((chats ?? []).map((c) => c.id)), [chats])
  const chatNames = useMemo(() => new Map((chats ?? []).map((c) => [c.id, displayName(c.name)])), [chats])
  /** 'new', or the id of the task being changed */
  const [editing, setEditing] = useState<string | null>(null)
  const [tab, setTab] = useState<string | null>(() => {
    try {
      return localStorage.getItem('rebox.tasks.tab') ?? 'schedule'
    } catch {
      return 'schedule'
    }
  })
  const chooseTab = (value: string | null) => {
    setTab(value)
    try {
      if (value) localStorage.setItem('rebox.tasks.tab', value)
    } catch {
      /* not kept */
    }
  }

  const save = async (input: TaskInput) => {
    if (editing === 'new') await add(input)
    else if (editing) await update(editing, input)
    setEditing(null)
  }
  const runNow = async (id: string) => {
    const started = await runTaskNow(id)
    if (!started) toastActions.add(t('Another task is running. Try again when it is done.'), 4000)
  }

  return (
    <Page title={t('Tasks')}>
      <Stack className="max-w-narrow-tasks mx-auto w-full" p="md" gap="sm">
        <Tabs value={tab} onChange={chooseTab}>
          <Tabs.List>
            <Tabs.Tab value="schedule" leftSection={<IconCalendarClock size={14} />}>
              {t('On schedule')}
            </Tabs.Tab>
            <Tabs.Tab value="events" leftSection={<IconBolt size={14} />}>
              {t('On events')}
            </Tabs.Tab>
          </Tabs.List>
        </Tabs>
        {tab === 'events' ? (
          <ReactionsPanel telegramConnected={telegramConnected} />
        ) : (
          <>
            <Flex justify="space-between" align="center" gap="xs">
              <Text size="xs" c="chatbox-tertiary">
                {t('These run by themselves at their time, each time in a new chat.')}
              </Text>
              <Tooltip label={t('New task')} withArrow openDelay={400}>
                <ActionIcon
                  variant="light"
                  size={36}
                  aria-label={t('New task') ?? 'New task'}
                  onClick={() => setEditing('new')}
                >
                  <IconPlus size={18} />
                </ActionIcon>
              </Tooltip>
            </Flex>
            {editing === 'new' && (
              <TaskEditor
                telegramConnected={telegramConnected}
                onSave={(i) => void save(i)}
                onCancel={() => setEditing(null)}
              />
            )}
            {tasks.length === 0 && editing !== 'new' && (
              <Text c="chatbox-tertiary" size="sm" ta="center" py="xl">
                {t('No tasks yet. Press + to set one up: a question that Rebox asks by itself at the time you choose.')}
              </Text>
            )}
            {tasks.map((task) =>
              editing === task.id ? (
                <TaskEditor
                  key={task.id}
                  task={task}
                  telegramConnected={telegramConnected}
                  onSave={(i) => void save(i)}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <TaskCard
                  key={task.id}
                  task={task}
                  running={running === task.id}
                  busy={running !== null}
                  chatName={task.chatId ? (chatNames.get(task.chatId) ?? String(t('(chat deleted)'))) : undefined}
                  copilotName={task.copilotId ? copilots.find((c) => c.id === task.copilotId)?.name : undefined}
                  chatExists={!!task.lastRun?.sessionId && chatIds.has(task.lastRun.sessionId)}
                  onOpenChat={() =>
                    task.lastRun?.sessionId &&
                    void navigate({ to: '/session/$sessionId', params: { sessionId: task.lastRun.sessionId } })
                  }
                  onRunNow={() => void runNow(task.id)}
                  onToggle={(enabled) => void setEnabled(task.id, enabled)}
                  onEdit={() => setEditing(task.id)}
                  onDelete={() => void remove(task.id)}
                />
              )
            )}
          </>
        )}
        <Divider mt="md" />
        <BackgroundSwitches size="xs" />
      </Stack>
    </Page>
  )
}
