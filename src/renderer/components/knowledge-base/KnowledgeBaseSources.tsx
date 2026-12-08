import { ActionIcon, Alert, Box, Button, Flex, Group, Paper, Stack, Switch, Text } from '@mantine/core'
import type { KbSourceInfo, KbSourcePick, KbSyncSummary } from '@shared/knowledge-base'
import { formatFileSize } from '@shared/utils'
import { IconFolder, IconFolderPlus, IconRefresh, IconX } from '@tabler/icons-react'
import { type FC, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toastError } from '@/packages/toast'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'

/**
 * Folders kept in step with the disk: the files of a folder are added to the knowledge base, and
 * "Update" brings in what was added, changed, moved or deleted since (see src/main/knowledge-base/
 * source-sync.ts). The folder is picked in the main process's own dialog.
 */

const ACTIVE = ['pending', 'processing']

function summaryLine(s: KbSyncSummary, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const parts: string[] = []
  if (s.added) parts.push(t('{{count}} added', { count: s.added }))
  if (s.changed) parts.push(t('{{count}} changed', { count: s.changed }))
  if (s.moved) parts.push(t('{{count}} moved', { count: s.moved }))
  if (s.removed) parts.push(t('{{count}} removed', { count: s.removed }))
  return parts.length ? parts.join(', ') : t('Nothing changed')
}

export const KnowledgeBaseSources: FC<{ kbId: number }> = ({ kbId }) => {
  const { t } = useTranslation()
  const controller = platform.getKnowledgeBaseController()
  const [sources, setSources] = useState<KbSourceInfo[]>([])
  const [found, setFound] = useState<Extract<KbSourcePick, { token: string }> | null>(null)
  const [busy, setBusy] = useState<number | 'add' | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      setSources((await controller.sourceList?.(kbId)) ?? [])
    } catch (e) {
      console.error('Failed to list folder sources', e)
    }
  }, [controller, kbId])

  useEffect(() => {
    void load()
    // folders not looked at for a while are brought up to date when the knowledge base is opened
    controller
      .sourceSyncStale?.(kbId)
      .then(() => load())
      .catch(() => undefined)
  }, [load, controller, kbId])

  const extension = useSettingsStore((state) => state.extension)
  const setSettings = useSettingsStore((state) => state.setSettings)
  const autoUpdate = extension.knowledgeBase?.autoUpdateFolders !== false
  const watching = extension.knowledgeBase?.watchFolders === true

  // while files of a folder are being indexed, watch the counts move
  const active = sources.some((s) => s.syncing || ACTIVE.some((k) => (s.counts[k] ?? 0) > 0))
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void load(), 3000)
    return () => clearInterval(timer)
  }, [active, load])

  if (!controller.sourcePick) return null

  const pick = async () => {
    setBusy('add')
    try {
      const result = await controller.sourcePick?.(kbId)
      if (!result || 'cancelled' in result) return
      if ('error' in result) toastError(result.error)
      else setFound(result)
    } finally {
      setBusy(null)
    }
  }

  const confirmAdd = async () => {
    if (!found) return
    setBusy('add')
    try {
      const result = await controller.sourceAdd?.(kbId, found.token)
      if (result && !result.ok) toastError(result.error)
      setFound(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const update = async (id: number, confirmRemovals = false) => {
    setBusy(id)
    try {
      const result = await controller.sourceSync?.(id, { confirmRemovals })
      if (result && !result.ok) toastError(result.error)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const restoreExcluded = async (id: number) => {
    setBusy(id)
    try {
      const result = await controller.sourceRestoreExcluded?.(id)
      if (result && !result.ok) toastError(result.error)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const remove = async (id: number, deleteFiles: boolean) => {
    setBusy(id)
    try {
      const result = await controller.sourceRemove?.(id, deleteFiles)
      if (result && !result.ok) toastError(result.error)
      setRemoving(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  return (
    <Box>
      <Paper withBorder radius="sm" p="sm">
        <Group justify="space-between" align="center">
          <Text size="sm" fw={600}>
            {t('Folders')}
          </Text>
          <Switch
            size="xs"
            label={t('Watch for changes')}
            checked={watching}
            onChange={(e) => {
              const checked = e.currentTarget.checked
              setSettings({
                extension: {
                  ...extension,
                  knowledgeBase: {
                    ...extension.knowledgeBase,
                    models: extension.knowledgeBase?.models ?? {},
                    watchFolders: checked,
                  },
                },
              })
              // the saved setting may lag behind: the main process is told directly
              void controller.sourceWatchRefresh?.(checked).then(() => load())
            }}
          />
          <Switch
            size="xs"
            label={t('Update automatically')}
            checked={autoUpdate}
            onChange={(e) =>
              setSettings({
                extension: {
                  ...extension,
                  knowledgeBase: {
                    models: extension.knowledgeBase?.models ?? {},
                    autoUpdateFolders: e.currentTarget.checked,
                  },
                },
              })
            }
          />
          <Button
            variant="subtle"
            size="xs"
            fw={600}
            leftSection={<IconFolderPlus size={14} />}
            loading={busy === 'add'}
            onClick={pick}
          >
            {t('Add folder')}
          </Button>
        </Group>

        {sources.length === 0 && !found && (
          <Text size="xs" c="dimmed" mt={4}>
            {t(
              'Connect a folder of notes or documents: its files are indexed, and Update brings in what was added, changed, moved or deleted since. This also happens by itself at start and when you open the knowledge base.'
            )}
          </Text>
        )}

        {sources.length > 0 && !watching && (
          <Text size="xs" c="dimmed" mt={4}>
            {t(
              'Watching is off: a new file shows up when you press Update, or by itself when you open this page and the folder was not checked for ten minutes. Turn on "Watch for changes" to follow the folders while Rebox runs.'
            )}
          </Text>
        )}

        {found && (
          <Alert variant="light" color="blue" mt="xs" title={t('Add this folder?')}>
            <Stack gap={4}>
              <Text size="xs" style={{ wordBreak: 'break-all' }}>
                {found.path}
              </Text>
              <Text size="sm">
                {t('{{count}} files, {{size}}', { count: found.files, size: formatFileSize(found.bytes) })}
                {found.truncated ? ` ${t('(only the first files are taken: there are too many)')}` : ''}
              </Text>
              <Text size="xs" c="dimmed">
                {t(
                  'Every file is indexed with the embedding model of this knowledge base, which takes time and, for a cloud model, costs money.'
                )}
              </Text>
              <Flex gap="sm" mt={4}>
                <Button size="xs" onClick={confirmAdd} loading={busy === 'add'} disabled={found.files === 0}>
                  {t('Add')}
                </Button>
                <Button size="xs" variant="default" onClick={() => setFound(null)} disabled={busy === 'add'}>
                  {t('Cancel')}
                </Button>
              </Flex>
            </Stack>
          </Alert>
        )}

        <Stack gap="xs" mt={sources.length ? 'xs' : 0}>
          {sources.map((s) => {
            const total = Object.values(s.counts).reduce((a, b) => a + b, 0)
            const pending = (s.counts.pending ?? 0) + (s.counts.processing ?? 0)
            const failed = s.counts.failed ?? 0
            const held = s.lastScan?.held
            return (
              <Paper key={s.id} withBorder radius="sm" p="xs">
                <Flex align="center" gap="xs">
                  <IconFolder size={16} color="var(--chatbox-tint-gray)" style={{ flexShrink: 0 }} />
                  <Text size="xs" flex={1} truncate="start" title={s.path}>
                    <bdi>{s.path}</bdi>
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="light"
                    leftSection={<IconRefresh size={12} />}
                    loading={busy === s.id || s.syncing}
                    disabled={!s.available}
                    onClick={() => update(s.id)}
                  >
                    {t('Update')}
                  </Button>
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    aria-label={t('Disconnect')}
                    onClick={() => setRemoving(removing === s.id ? null : s.id)}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                </Flex>
                <Text size="xs" c="dimmed" mt={2}>
                  {t('{{count}} files', { count: total })}
                  {pending > 0 ? ` · ${t('{{count}} being indexed', { count: pending })}` : ''}
                  {failed > 0 ? ` · ${t('{{count}} failed', { count: failed })}` : ''}
                  {s.lastScanAt ? ` · ${t('Updated {{date}}', { date: new Date(s.lastScanAt).toLocaleString() })}` : ''}
                  {s.lastScan ? ` (${summaryLine(s.lastScan, t)})` : ''}
                </Text>
                {watching && s.watch === 'on' && (
                  <Text size="xs" c="dimmed" mt={2}>
                    {t('Following changes: a minute after the last one, the folder is updated.')}
                  </Text>
                )}
                {watching && s.watch === 'failed' && (
                  <Text size="xs" c="yellow.8" mt={2}>
                    {t(
                      'Changes cannot be followed in this folder (a system limit); it is checked every few minutes instead.'
                    )}
                  </Text>
                )}
                {!s.available && (
                  <Text size="xs" c="red" mt={2}>
                    {t(
                      'The folder cannot be read now (a disk that is not connected, or a renamed folder). Nothing was changed.'
                    )}
                  </Text>
                )}
                {s.lastScan?.truncated && (
                  <Text size="xs" c="yellow.8" mt={2}>
                    {t(
                      'The folder has too many files; only the first ones are indexed, and nothing is removed until it is smaller.'
                    )}
                  </Text>
                )}
                {held && held.count > 0 && (
                  <Flex align="center" gap="xs" mt={4} wrap="wrap">
                    <Text size="xs" c="yellow.8">
                      {held.reason === 'mass-removal'
                        ? t('{{count}} files have disappeared from the folder. Remove them from the knowledge base?', {
                            count: held.count,
                          })
                        : t(
                            '{{count}} files were not found, but the folder could not be read completely, so they were kept.',
                            { count: held.count }
                          )}
                    </Text>
                    {held.reason === 'mass-removal' && (
                      <Button
                        size="compact-xs"
                        color="red"
                        variant="light"
                        onClick={() => update(s.id, true)}
                        loading={busy === s.id}
                      >
                        {t('Remove them')}
                      </Button>
                    )}
                  </Flex>
                )}
                {s.excluded > 0 && (
                  <Flex align="center" gap="xs" mt={2}>
                    <Text size="xs" c="dimmed">
                      {t('{{count}} files removed by hand are skipped.', { count: s.excluded })}
                    </Text>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => restoreExcluded(s.id)}
                      disabled={busy === s.id}
                    >
                      {t('Bring them back')}
                    </Button>
                  </Flex>
                )}
                {removing === s.id && (
                  <Flex gap="xs" mt={4} align="center" wrap="wrap">
                    <Text size="xs">{t('Disconnect this folder:')}</Text>
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={() => remove(s.id, false)}
                      loading={busy === s.id}
                    >
                      {t('Keep its files in the knowledge base')}
                    </Button>
                    <Button
                      size="compact-xs"
                      color="red"
                      variant="light"
                      onClick={() => remove(s.id, true)}
                      loading={busy === s.id}
                    >
                      {t('Delete its files from the knowledge base')}
                    </Button>
                  </Flex>
                )}
              </Paper>
            )
          })}
        </Stack>
      </Paper>
    </Box>
  )
}
