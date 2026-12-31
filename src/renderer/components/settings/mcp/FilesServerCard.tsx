import { ActionIcon, Button, Flex, Paper, Stack, Switch, Text } from '@mantine/core'
import { IconBrandVscode, IconFolder, IconFolderPlus, IconFolderSearch, IconPlus, IconX } from '@tabler/icons-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useMCPServerStatus } from '@/hooks/mcp'
import { builtinServerLabel, DEFAULT_FILE_ACCESS } from '@/packages/mcp/builtin'
import { addSharedFolder, removeSharedFolder, setFilesAllowWrite, shareFolder } from '@/packages/mcp/files'
import platform from '@/platform'
import { useMcpSettings } from '@/stores/settingsStore'
import * as toastActions from '@/stores/toastActions'
import { FILES_SERVER_ID, folderLabel } from '../../../../shared/mcp-files'
import type { OpenFolderResult } from '../../../../shared/open-folder'

/** Opens a shared folder in VS Code or in the file manager; says so when that did not work */
async function openFolder(channel: 'folder:open-in-vscode' | 'folder:show', folder: string) {
  try {
    const result = (await window.electronAPI.invoke(channel, folder)) as OpenFolderResult
    if (!result.ok) toastActions.add(result.error, 5000)
  } catch (err) {
    toastActions.add(err instanceof Error ? err.message : String(err), 5000)
  }
}

/**
 * Built-in Files server: the folders the model may work with, and whether it may change them.
 * Shown in the settings and in the window of the sidebar's folder button, so a folder is changed in one place.
 */
export const FilesServerCard: FC<{
  enabled: boolean
  onEnabledChange: (id: string, checked: boolean) => void
  /** inside a small window: no shadow and no margin of its own */
  compact?: boolean
}> = ({ enabled, onEnabledChange, compact }) => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const status = useMCPServerStatus(FILES_SERVER_ID)
  const access = mcp.fileAccess ?? DEFAULT_FILE_ACCESS
  const recent = (mcp.recentFolders ?? []).filter((f) => !access.folders.includes(f))
  return (
    <Paper
      shadow={compact ? undefined : 'xs'}
      radius="md"
      withBorder={!compact}
      p={compact ? 0 : 'sm'}
      mb={compact ? 0 : 'sm'}
    >
      <Flex justify="space-between" align="center">
        <Text size="sm" fw={600}>
          {builtinServerLabel(FILES_SERVER_ID)}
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
              {platform.type === 'desktop' && (
                <>
                  <ActionIcon
                    variant="subtle"
                    color="chatbox-tertiary"
                    size={18}
                    aria-label={t('Open in Visual Studio Code') ?? 'Open in Visual Studio Code'}
                    title={t('Open in Visual Studio Code') ?? undefined}
                    onClick={() => void openFolder('folder:open-in-vscode', folder)}
                  >
                    <ScalableIcon icon={IconBrandVscode} size={14} />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    color="chatbox-tertiary"
                    size={18}
                    aria-label={t('Show in the file manager') ?? 'Show in the file manager'}
                    title={t('Show in the file manager') ?? undefined}
                    onClick={() => void openFolder('folder:show', folder)}
                  >
                    <ScalableIcon icon={IconFolderSearch} size={14} />
                  </ActionIcon>
                </>
              )}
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
      {recent.length > 0 && (
        <Stack gap={2} mt="sm">
          <Text size="xs" c="chatbox-tertiary">
            {t('Recent folders')}
          </Text>
          {recent.map((folder) => (
            <Flex
              key={folder}
              component="button"
              type="button"
              align="center"
              gap="xs"
              px="xs"
              py={4}
              className="rounded-md cursor-pointer border-0 bg-transparent text-left hover:bg-chatbox-background-secondary"
              title={folder}
              aria-label={`${t('Add folder')}: ${folder}`}
              onClick={() => shareFolder(folder)}
            >
              <ScalableIcon icon={IconPlus} size={14} className="text-chatbox-tertiary flex-shrink-0" />
              <Text size="xs" flex={1} truncate="end">
                <bdi>{folderLabel(folder)}</bdi>
              </Text>
              <Text size="xs" c="chatbox-tertiary" maw="55%" truncate="start">
                <bdi>{folder}</bdi>
              </Text>
            </Flex>
          ))}
        </Stack>
      )}
    </Paper>
  )
}
