import { Alert, Button, Checkbox, Flex, SimpleGrid, Stack, Text } from '@mantine/core'
import type { ConfigBackupInfo } from '@shared/config-backups'
import { formatFileSize } from '@shared/utils'
import { IconInfoCircle } from '@tabler/icons-react'
import dayjs from 'dayjs'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackupImport } from '@/components/settings/BackupImport'
import { KeyStorageSection } from '@/components/settings/KeyStorageSection'
import { Fold, OtherRow, Part } from '@/components/settings/rows'
import {
  backupFilename,
  createBackupExport,
  ExportDataItem,
  type ExportReport,
  exportToArchive,
} from '@/packages/backup/export'
import { getArchiveBridge } from '@/packages/backup/platform-bridge'
import platform from '@/platform'
import { router } from '@/router'
import storage from '@/storage'
import { getMetaStorage, recoverSessionList } from '@/stores/chatStore'

/**
 * What is done with the data as a whole: a backup, its restore, and, folded, what is needed seldom.
 */
export const DataSettings: FC = () => {
  const { t } = useTranslation()

  const [isExporting, setIsExporting] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [exportReport, setExportReport] = useState<ExportReport | null>(null)
  const [exportError, setExportError] = useState('')
  const [includeBlobs, setIncludeBlobs] = useState(true)
  const [blobsInfo, setBlobsInfo] = useState<{ count: number; bytes: number } | null>(null)
  const archiveBridge = getArchiveBridge()

  useEffect(() => {
    platform
      .backupBlobsInfo?.()
      .then(setBlobsInfo)
      .catch(() => undefined)
  }, [])
  const [exportItems, setExportItems] = useState<ExportDataItem[]>([
    ExportDataItem.Setting,
    ExportDataItem.Conversations,
    ExportDataItem.Copilot,
    ExportDataItem.Reading,
  ])

  const isLoading = isExporting || isImporting

  const onExport = async () => {
    if (isLoading) return

    setIsExporting(true)
    setExportReport(null)
    setExportError('')
    try {
      const date = new Date()
      const sources = {
        getAllKeys: () => storage.getAllKeys(),
        getItem: (key: string) => storage.getItem(key, null),
        getChatList: async () => (await getMetaStorage()).getAll(),
      }
      if (archiveBridge) {
        // zip written by the main process: chats and settings plus the attachments
        const done = await exportToArchive(
          exportItems,
          includeBlobs && exportItems.includes(ExportDataItem.Conversations),
          sources,
          archiveBridge,
          date
        )
        if (!('cancelled' in done))
          setExportReport({ ...done.report, skipped: [...done.report.skipped], blobs: done.result.blobs.count })
      } else {
        const { generate, report } = createBackupExport(exportItems, sources, date)
        await platform.exporter.exportStreamingJson(backupFilename(date), generate)
        setExportReport({ ...report, skipped: [...report.skipped] })
      }
    } catch (error) {
      console.error('Export failed:', error)
      setExportError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsExporting(false)
    }
  }

  const toggle = (item: ExportDataItem, on: boolean) =>
    setExportItems(on ? [...exportItems.filter((x) => x !== item), item] : exportItems.filter((x) => x !== item))
  const attachments = blobsInfo
    ? t('Attachments and generated images ({{count}} files, {{size}})', {
        count: blobsInfo.count,
        size: formatFileSize(blobsInfo.bytes),
      })
    : t('Attachments and generated images')

  return (
    <Stack gap="lg">
      <Part name={t('Backup')}>
        <Stack gap="sm" py={6}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="xs">
            <Checkbox
              checked={exportItems.includes(ExportDataItem.Conversations)}
              label={t('Chat History')}
              disabled={isLoading}
              onChange={(e) => toggle(ExportDataItem.Conversations, e.currentTarget.checked)}
            />
            {archiveBridge && (
              <Checkbox
                checked={includeBlobs && exportItems.includes(ExportDataItem.Conversations)}
                label={attachments}
                disabled={isLoading || !exportItems.includes(ExportDataItem.Conversations)}
                onChange={(e) => setIncludeBlobs(e.currentTarget.checked)}
              />
            )}
            {[
              { label: t('Settings'), value: ExportDataItem.Setting },
              { label: t('My Copilots'), value: ExportDataItem.Copilot },
              { label: t('Highlights, bookmarks and books'), value: ExportDataItem.Reading },
              { label: t('API KEY & License'), value: ExportDataItem.Key },
            ].map(({ label, value }) => (
              <Checkbox
                key={value}
                checked={exportItems.includes(value)}
                label={label}
                disabled={isLoading}
                onChange={(e) => toggle(value, e.currentTarget.checked)}
              />
            ))}
          </SimpleGrid>
          {exportItems.includes(ExportDataItem.Key) && (
            <Text size="xs" c="chatbox-warning">
              {t('API keys are saved in the file as plain text. Keep it private.')}
            </Text>
          )}
          <Button
            className="self-start"
            variant="light"
            onClick={onExport}
            disabled={isLoading || exportItems.length === 0}
            loading={isExporting}
          >
            {isExporting ? t('Exporting...') : t('Export Selected Data')}
          </Button>
          {exportError && (
            <Alert variant="light" color="red" title={t('Export failed')} icon={<IconInfoCircle />}>
              {exportError}
            </Alert>
          )}
          {exportReport && (
            <Alert
              variant="light"
              color={exportReport.skipped.length ? 'yellow' : 'green'}
              title={
                exportReport.skipped.length
                  ? t('Saved, but {{count}} item(s) could not be read', { count: exportReport.skipped.length })
                  : t('Saved')
              }
              icon={<IconInfoCircle />}
            >
              <Stack gap={2}>
                <Text size="sm">
                  {t('Chats: {{count}}', { count: exportReport.chats })}
                  {exportReport.settings ? ` · ${t('Settings')}` : ''}
                  {exportReport.copilots ? ` · ${t('My Copilots')}` : ''}
                  {exportReport.reading ? ` · ${t('Highlights, bookmarks and books')}` : ''}
                  {exportReport.blobs ? ` · ${t('Attachments: {{count}}', { count: exportReport.blobs })}` : ''}
                </Text>
                {exportReport.skipped.map((entry) => (
                  <Text key={entry.key} size="xs">
                    {entry.key}: {entry.reason}
                  </Text>
                ))}
                <Text size="xs" c="chatbox-tertiary">
                  {exportReport.blobs !== undefined
                    ? t(
                        'Not included: knowledge bases, ZIM libraries, models, and folder and command permissions (Rebox asks for those again).'
                      )
                    : t(
                        'Not included: attachments and generated images, knowledge bases, ZIM libraries, models, and folder and command permissions (Rebox asks for those again).'
                      )}
                </Text>
              </Stack>
            </Alert>
          )}
        </Stack>
      </Part>
      <Part name={t('Restore from a backup')}>
        <Stack gap="sm" py={6}>
          <Text size="xs" c="chatbox-tertiary">
            {t('The file is checked first, and you see what would change before anything is written.')}
          </Text>
          <BackupImport disabled={isExporting} onBusyChange={setIsImporting} />
        </Stack>
      </Part>
      <KeyStorageSection />
      <div>
        {!!platform.configBackupsList && (
          <Fold name={t('Automatic copies of settings')} inside={[t('every few hours, up to 30 days')]}>
            <ConfigBackups />
          </Fold>
        )}
        <Fold
          name={t('If something is wrong')}
          inside={[t('Lost chats'), t('Diagnostic Logs'), ...(platform.type === 'desktop' ? [t('Welcome setup')] : [])]}
        >
          <LostChats />
          <Logs />
          {platform.type === 'desktop' && (
            <OtherRow
              name={t('Welcome setup')}
              hint={t(
                'The short setup of the first start: keys, a model, the offline resources. Run it again any time.'
              )}
            >
              <Button size="xs" variant="light" onClick={() => void router.navigate({ to: '/welcome' })}>
                {t('Run the welcome setup')}
              </Button>
            </OtherRow>
          )}
          <StorageUse />
        </Fold>
      </div>
    </Stack>
  )
}

const StorageUse: FC = () => {
  const { t } = useTranslation()
  const [use, setUse] = useState<StorageEstimate>()
  useEffect(() => {
    void window.navigator.storage
      ?.estimate?.()
      .then(setUse)
      .catch(() => undefined)
  }, [])
  if (!use?.usage) return null
  return (
    <OtherRow name={t('Room taken by chats and settings')}>
      <Text size="sm" c="chatbox-tertiary">
        {formatFileSize(use.usage)}
      </Text>
    </OtherRow>
  )
}

const LostChats: FC = () => {
  const { t } = useTranslation()
  const [isRecovering, setIsRecovering] = useState(false)
  const [recoveryResult, setRecoveryResult] = useState<{
    success: boolean
    recovered?: number
    failed?: number
    error?: string
  } | null>(null)

  const handleRecover = async () => {
    setIsRecovering(true)
    setRecoveryResult(null)
    try {
      const result = await recoverSessionList()
      setRecoveryResult({ success: true, recovered: result.recovered, failed: result.failed })
    } catch (error) {
      console.error('Failed to recover session list:', error)
      setRecoveryResult({ success: false, error: String(error) })
    } finally {
      setIsRecovering(false)
    }
  }

  const hasPartialFailure = recoveryResult?.success && recoveryResult.failed && recoveryResult.failed > 0

  return (
    <>
      <OtherRow
        name={t('Lost chats')}
        hint={t('If conversations are missing from the list, use this feature to scan and recover them from storage')}
      >
        <Button size="xs" variant="light" onClick={handleRecover} disabled={isRecovering} loading={isRecovering}>
          {isRecovering ? t('Recovering...') : t('Recover Conversation List')}
        </Button>
      </OtherRow>
      {recoveryResult && (
        <Alert
          className="self-start"
          variant="light"
          color={recoveryResult.success ? (hasPartialFailure ? 'yellow' : 'green') : 'red'}
          title={
            recoveryResult.success
              ? t('Recovered {{count}} conversations', { count: recoveryResult.recovered })
              : t('Recovery failed')
          }
          icon={<IconInfoCircle />}
        >
          {recoveryResult.success ? (
            <Stack gap="xs">
              <Text size="sm">{t('The conversation list has been successfully recovered')}</Text>
              {hasPartialFailure && (
                <Text size="sm" c="orange">
                  {t('{{count}} conversations could not be recovered due to data read errors', {
                    count: recoveryResult.failed,
                  })}
                </Text>
              )}
            </Stack>
          ) : (
            <Text size="sm">{recoveryResult.error || t('Unknown error')}</Text>
          )}
        </Alert>
      )}
    </>
  )
}

/** The automatic copies of the settings the app keeps by itself, with a restore */
const ConfigBackups: FC = () => {
  const { t } = useTranslation()
  const [backups, setBackups] = useState<ConfigBackupInfo[] | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    platform
      .configBackupsList?.()
      .then(setBackups)
      .catch(() => setBackups([]))
  }, [])

  const restore = async (filename: string) => {
    setBusy(true)
    setMessage('')
    const result = await platform.configBackupRestore?.(filename)
    // on success the app restarts; "cancelled" is the user saying no in the native window
    if (result && !result.ok && result.error !== 'cancelled') setMessage(result.error || String(t('Unknown error')))
    setBusy(false)
  }

  return (
    <Stack gap="sm">
      <Text size="xs" c="chatbox-tertiary">
        {t(
          'Rebox keeps copies of your settings and My Copilots by itself (every few hours, up to 30 days). Chats are not in them. Use Export for chats.'
        )}
      </Text>
      <Stack gap={4}>
        {message && (
          <Alert variant="light" color="red" icon={<IconInfoCircle />}>
            {message}
          </Alert>
        )}
        {backups === null && <Text size="sm">{t('Loading...')}</Text>}
        {backups?.length === 0 && <Text size="sm">{t('No copies yet')}</Text>}
        {backups?.slice(0, 20).map((b) => (
          <Flex key={b.filename} align="center" justify="space-between" gap="sm">
            <Stack gap={0}>
              <Text size="sm">{new Date(b.createdAt).toLocaleString()}</Text>
              <Text size="xs" c="chatbox-tertiary">
                {b.valid
                  ? t('{{providers}} providers, {{copilots}} copilots, {{size}}', {
                      providers: b.providers,
                      copilots: b.copilots,
                      size: formatFileSize(b.size),
                    })
                  : t('Damaged')}
              </Text>
            </Stack>
            <Button size="xs" variant="default" disabled={!b.valid || busy} onClick={() => restore(b.filename)}>
              {t('Restore')}
            </Button>
          </Flex>
        ))}
      </Stack>
    </Stack>
  )
}

const Logs: FC = () => {
  const { t } = useTranslation()
  const [isExporting, setIsExporting] = useState(false)
  const [exportResult, setExportResult] = useState<{
    success: boolean
    error?: string
  } | null>(null)

  const handleExportLogs = async () => {
    setIsExporting(true)
    setExportResult(null)
    try {
      const logs = await platform.exportLogs()
      if (!logs || logs.trim() === '') {
        setExportResult({ success: true })
        return
      }

      const date = new Date()
      const dateStr = dayjs(date).format('YYYY-M-D_H-m')
      await platform.exporter.exportTextFile(`chatbox-logs-${dateStr}.txt`, logs)
      setExportResult({ success: true })
    } catch (error) {
      console.error('Failed to export logs:', error)
      setExportResult({ success: false, error: String(error) })
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <>
      <OtherRow
        name={t('Diagnostic Logs')}
        hint={t(
          'Export application logs for troubleshooting. These logs may be requested by support to help diagnose issues.'
        )}
      >
        <Button size="xs" variant="light" onClick={handleExportLogs} disabled={isExporting} loading={isExporting}>
          {isExporting ? t('Exporting...') : t('Export Logs')}
        </Button>
      </OtherRow>
      {exportResult && !exportResult.success && (
        <Alert className="self-start" variant="light" color="red" title={t('Export failed')} icon={<IconInfoCircle />}>
          <Text size="sm">{exportResult.error || t('Unknown error')}</Text>
        </Alert>
      )}
    </>
  )
}
