import { ActionIcon, Anchor, Badge, Button, Flex, Group, Paper, Progress, Stack, Text, Tooltip } from '@mantine/core'
import { KIWIX_DOWNLOAD_MB } from '@shared/zim'
import { IconBook, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useZimLibrary } from '@/hooks/zim'
import { cancelKiwixDownload, chooseZimFiles, downloadKiwix, isZimSupported } from '@/packages/zim'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'

const MB = 1024 * 1024
const KIWIX_LIBRARY = 'https://library.kiwix.org'

function basename(file: string) {
  return file.split(/[\\/]/).pop() ?? file
}

/**
 * ZIM libraries (offline Wikipedia, MedlinePlus, DevDocs… from library.kiwix.org): searched with
 * their own full-text index through kiwix-serve, never embedded. Attached to a chat from the
 * knowledge base menu next to the input.
 */
export function ZimLibraryCard() {
  const { t } = useTranslation()
  const setSettings = useSettingsStore((s) => s.setSettings)
  const { files, status, refetch } = useZimLibrary()
  if (!isZimSupported() || !status) return null

  const { kiwix, books, error } = status
  const setFiles = (next: string[]) =>
    setSettings((draft) => {
      draft.zimLibrary = { files: next }
    })
  const addFiles = async () => {
    const chosen = await chooseZimFiles()
    if (chosen.length) setFiles([...new Set([...files, ...chosen])])
  }
  const received = kiwix.received ?? 0
  const total = kiwix.total ?? 0

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="xs">
        <div>
          <Text fw={600} size="sm">
            {t('ZIM libraries')}
          </Text>
          <Text size="xs" c="chatbox-tertiary">
            {t(
              'Offline encyclopedias and references (Wikipedia, MedlinePlus, DevDocs…) from the Kiwix library. Rebox searches them with their own full-text index, without indexing anything again. Attach one to a chat from the knowledge base menu next to the input.'
            )}{' '}
            <Anchor size="xs" onClick={() => platform.openLink(KIWIX_LIBRARY)}>
              library.kiwix.org
            </Anchor>
          </Text>
        </div>

        {kiwix.state === 'downloading' && (
          <Stack gap={4}>
            <Progress value={total ? (received / total) * 100 : 0} size="sm" />
            <Group justify="space-between">
              <Text
                size="xs"
                c="chatbox-tertiary"
              >{`kiwix-serve: ${(received / MB).toFixed(0)} / ${(total / MB).toFixed(0)} MB`}</Text>
              <Button
                size="compact-xs"
                variant="subtle"
                color="chatbox-gray"
                onClick={() => cancelKiwixDownload().then(() => refetch())}
              >
                {t('Cancel')}
              </Button>
            </Group>
          </Stack>
        )}

        {kiwix.state === 'error' && kiwix.error && (
          <Text size="xs" c="chatbox-error">
            {kiwix.error}
          </Text>
        )}
        {error && (
          <Text size="xs" c="chatbox-error">
            {error}
          </Text>
        )}

        {files.length > 0 && (
          <Stack gap={2}>
            {files.map((file) => {
              const book = books.find((b) => b.file === file)
              return (
                <Flex
                  key={file}
                  align="center"
                  gap="xs"
                  px="xs"
                  py={4}
                  className="rounded-md bg-chatbox-background-secondary"
                >
                  <ScalableIcon icon={IconBook} size={14} className="text-chatbox-tertiary flex-shrink-0" />
                  <Stack gap={0} flex={1} miw={0}>
                    <Text size="xs" fw={500} truncate="end">
                      {book?.title || basename(file)}
                    </Text>
                    <Text size="xs" c="chatbox-tertiary" truncate="end" title={file}>
                      {book
                        ? `${t('{{count}} articles', { count: book.articleCount })} · ${book.language} · ${basename(file)}`
                        : file}
                    </Text>
                  </Stack>
                  {book && !book.fullText && (
                    <Tooltip label={t('This file has no full-text index: only article titles can be searched.')}>
                      <Badge size="xs" variant="light" color="chatbox-gray">
                        {t('titles only')}
                      </Badge>
                    </Tooltip>
                  )}
                  <ActionIcon
                    variant="subtle"
                    color="chatbox-tertiary"
                    size={18}
                    aria-label={t('Remove')}
                    onClick={() => setFiles(files.filter((f) => f !== file))}
                  >
                    <ScalableIcon icon={IconX} size={12} />
                  </ActionIcon>
                </Flex>
              )
            })}
          </Stack>
        )}

        {kiwix.state !== 'downloading' && (
          <Group gap="xs">
            {kiwix.state !== 'installed' && kiwix.supported && (
              <Button size="xs" onClick={() => downloadKiwix().then(() => refetch())}>
                {t('Download kiwix-serve ({{size}} MB)', { size: KIWIX_DOWNLOAD_MB })}
              </Button>
            )}
            <Button size="xs" variant="light" onClick={addFiles}>
              {t('Add ZIM files…')}
            </Button>
            {kiwix.state === 'installed' && kiwix.source === 'system' && (
              <Text size="xs" c="chatbox-tertiary">
                {t('Using kiwix-serve installed in the system')}
              </Text>
            )}
          </Group>
        )}
        {!kiwix.supported && kiwix.state !== 'installed' && (
          <Text size="xs" c="chatbox-tertiary">
            {t('There is no kiwix-serve build for this computer; install kiwix-tools and Rebox will use it.')}
          </Text>
        )}
      </Stack>
    </Paper>
  )
}
