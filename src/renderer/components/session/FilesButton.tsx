import { ActionIcon, Indicator, Popover, Tooltip } from '@mantine/core'
import { IconFolder } from '@tabler/icons-react'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { FilesServerCard } from '@/components/settings/mcp/FilesServerCard'
import { useToggleMCPServer } from '@/hooks/mcp'
import { BUILTIN_MCP_SERVERS } from '@/packages/mcp/builtin'
import { useMcpSettings } from '@/stores/settingsStore'
import { FILES_SERVER_ID, folderLabel } from '../../../shared/mcp-files'

/**
 * The folders the model may work with, one click away from the sidebar: the same card as in the settings,
 * in a window over the button. A dot says that Files are on; the hint names the folders.
 */
export const FilesButton: FC = () => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const onEnabledChange = useToggleMCPServer()
  const [opened, setOpened] = useState(false)
  if (!BUILTIN_MCP_SERVERS.some((s) => s.id === FILES_SERVER_ID)) return null
  const enabled = mcp.enabledBuiltinServers.includes(FILES_SERVER_ID)
  const folders = mcp.fileAccess?.folders ?? []
  const active = enabled && folders.length > 0
  const label = active ? `${t('Files')}: ${folders.map(folderLabel).join(', ')}` : t('Files')
  return (
    <Popover opened={opened} onChange={setOpened} position="top-start" width={340} shadow="md" withArrow={false}>
      <Popover.Target>
        <Tooltip label={label} openDelay={300} disabled={opened}>
          <ActionIcon
            variant="subtle"
            color="chatbox-tertiary"
            size={32}
            aria-label={t('Files') ?? 'Files'}
            onClick={() => setOpened((o) => !o)}
          >
            <Indicator disabled={!active} size={7} offset={2} color="chatbox-brand" processing={false}>
              <ScalableIcon icon={IconFolder} size={18} />
            </Indicator>
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <FilesServerCard enabled={enabled} onEnabledChange={onEnabledChange} compact />
      </Popover.Dropdown>
    </Popover>
  )
}
