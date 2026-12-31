import { Flex, Paper, SimpleGrid, Stack, Switch, Text } from '@mantine/core'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToggleMCPServer } from '@/hooks/mcp'
import { BUILTIN_MCP_SERVERS, type BuildinMCPServerConfig } from '@/packages/mcp/builtin'
import platform from '@/platform'
import { useMcpSettings, useSettingsStore } from '@/stores/settingsStore'
import { CORE_SERVER_ID } from '../../../../shared/artifacts'
import { FILES_SERVER_ID } from '../../../../shared/mcp-files'
import { FilesServerCard } from './FilesServerCard'
import { SHELL_SERVER_ID } from '../../../../shared/mcp-shell'

const ServerCard: FC<{
  config: BuildinMCPServerConfig
  enabled: boolean
  onEnabledChange: (id: string, checked: boolean) => void
}> = (props) => {
  return (
    <Paper shadow="xs" radius="md" withBorder p="sm">
      <Flex justify="space-between" align="center">
        <Text size="sm" fw={600}>
          {props.config.label}
        </Text>
        <Switch
          size="xs"
          checked={props.enabled}
          onChange={(e) => props.onEnabledChange(props.config.id, e.currentTarget.checked)}
        />
      </Flex>
      <Text size="xs" mt="sm" c="chatbox-tertiary">
        {props.config.description}
      </Text>
      {props.config.id === SHELL_SERVER_ID && props.enabled && <ShellAskSwitch />}
      {props.config.id === CORE_SERVER_ID && props.enabled && <CoreAutopilotSwitch />}
    </Paper>
  )
}

/** Core: whether the model may make scheduled tasks without asking (off by default) */
const CoreAutopilotSwitch: FC = () => {
  const { t } = useTranslation()
  const autopilot = useMcpSettings().coreAutopilot === true
  const setSettings = useSettingsStore((s) => s.setSettings)
  return (
    <Stack gap={4} mt="sm">
      <Switch
        size="xs"
        label={t('Autopilot')}
        checked={autopilot}
        onChange={(e) => {
          const on = e.currentTarget.checked
          setSettings((draft) => {
            draft.mcp.coreAutopilot = on
          })
        }}
      />
      <Text size="xs" c={autopilot ? 'chatbox-warning' : 'chatbox-tertiary'}>
        {autopilot
          ? t(
              'The model makes scheduled tasks without asking you: at most 10 of its own, never with Telegram, and never from a task, Telegram or API message. Each one shows in the chat with a Remove button.'
            )
          : t('Off: the model asks you before it makes a scheduled task.')}
      </Text>
    </Stack>
  )
}

/** Shell: whether every run is shown first (the setting lives in the main process) */
const ShellAskSwitch: FC = () => {
  const { t } = useTranslation()
  const [ask, setAsk] = useState<boolean | null>(null)
  useEffect(() => {
    platform.shellGetAutoRun?.().then((autoRun) => setAsk(!autoRun))
  }, [])
  if (ask === null) return null
  return (
    <Stack gap={4} mt="sm">
      <Switch
        size="xs"
        label={t('Ask before every command')}
        checked={ask}
        onChange={async (e) => {
          const wantAsk = e.currentTarget.checked
          const autoRun = await platform.shellSetAutoRun?.(!wantAsk)
          setAsk(!autoRun)
        }}
      />
      {!ask && (
        <Text size="xs" c="chatbox-warning">
          {t('Commands and Python run without being shown to you first.')}
        </Text>
      )}
    </Stack>
  )
}

export const BuiltinServersSection: FC = () => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const onEnabledChange = useToggleMCPServer()
  const hasFiles = BUILTIN_MCP_SERVERS.some((s) => s.id === FILES_SERVER_ID)
  return (
    <>
      <Text size="sm" fw={600} mb={4}>
        {t('Builtin MCP Servers')}
      </Text>
      <Text size="xs" c="chatbox-tertiary" mb={12}>
        {t('Ready-to-use MCP servers. Turn one on to give the model its tools.')}
      </Text>
      {hasFiles && (
        <FilesServerCard
          enabled={mcp.enabledBuiltinServers.includes(FILES_SERVER_ID)}
          onEnabledChange={onEnabledChange}
        />
      )}
      <SimpleGrid type="container" cols={{ base: 1, '450px': 2, '800px': 3, '1200px': 4 }}>
        {BUILTIN_MCP_SERVERS.filter((config) => config.id !== FILES_SERVER_ID).map((config) => (
          <ServerCard
            key={config.id}
            config={config}
            enabled={mcp.enabledBuiltinServers.includes(config.id)}
            onEnabledChange={onEnabledChange}
          />
        ))}
      </SimpleGrid>
    </>
  )
}
