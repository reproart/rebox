import { ActionIcon, Button, Flex, Paper, SimpleGrid, Stack, Switch, Text } from '@mantine/core'
import { IconFolder, IconFolderPlus, IconX } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useMCPServerStatus, useToggleMCPServer } from '@/hooks/mcp'
import { BUILTIN_MCP_SERVERS, type BuildinMCPServerConfig, DEFAULT_FILE_ACCESS } from '@/packages/mcp/builtin'
import { addSharedFolder, removeSharedFolder, setFilesAllowWrite } from '@/packages/mcp/files'
import platform from '@/platform'
import { useMcpSettings } from '@/stores/settingsStore'
import { FILES_SERVER_ID } from '../../../../shared/mcp-files'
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
          {props.config.name}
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
    </Paper>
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

/** Built-in Files server: the folders the model may work with, and whether it may change them */
const FilesServerCard: FC<{ enabled: boolean; onEnabledChange: (id: string, checked: boolean) => void }> = ({
  enabled,
  onEnabledChange,
}) => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const status = useMCPServerStatus(FILES_SERVER_ID)
  const access = mcp.fileAccess ?? DEFAULT_FILE_ACCESS
  return (
    <Paper shadow="xs" radius="md" withBorder p="sm" mb="sm">
      <Flex justify="space-between" align="center">
        <Text size="sm" fw={600}>
          {t('Files')}
        </Text>
        <Switch
          size="xs"
          checked={enabled}
          onChange={(e) => onEnabledChange(FILES_SERVER_ID, e.currentTarget.checked)}
        />
      </Flex>
      <Text size="xs" mt="xs" c="chatbox-tertiary">
        {t(
          'The model can read and search files in the folders you choose, and edit them if you allow it. Every change asks for your confirmation; nothing gets deleted.'
        )}
      </Text>
      {access.folders.length > 0 && (
        <Stack gap={2} mt="sm">
          {access.folders.map((folder) => (
            <Flex
              key={folder}
              align="center"
              gap="xs"
              px="xs"
              py={4}
              className="rounded-md bg-chatbox-background-secondary"
            >
              <ScalableIcon icon={IconFolder} size={14} className="text-chatbox-tertiary flex-shrink-0" />
              <Text size="xs" flex={1} truncate="start" title={folder}>
                {/* truncate="start" works through RTL; isolate the path so its leading "/" stays in front */}
                <bdi>{folder}</bdi>
              </Text>
              <ActionIcon
                variant="subtle"
                color="chatbox-tertiary"
                size={18}
                aria-label={t('Remove')}
                onClick={() => removeSharedFolder(folder)}
              >
                <ScalableIcon icon={IconX} size={12} />
              </ActionIcon>
            </Flex>
          ))}
        </Stack>
      )}
      {enabled && status?.error && (
        <Text size="xs" mt="xs" c="chatbox-error">
          {status.error}
        </Text>
      )}
      <Flex mt="sm" justify="space-between" align="center" gap="sm" wrap="wrap">
        <Button
          size="xs"
          variant="light"
          leftSection={<ScalableIcon icon={IconFolderPlus} size={14} />}
          onClick={() => void addSharedFolder()}
        >
          {t('Add folder')}
        </Button>
        <Switch
          size="xs"
          label={t('Allow changes')}
          checked={access.allowWrite}
          onChange={(e) => setFilesAllowWrite(e.currentTarget.checked)}
        />
      </Flex>
    </Paper>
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
