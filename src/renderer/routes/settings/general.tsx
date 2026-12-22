import { Alert, Button, Checkbox, Divider, Flex, Radio, Stack, Switch, Text, TextInput, Title } from '@mantine/core'
import type { ConfigBackupInfo } from '@shared/config-backups'
import { type Language, Theme } from '@shared/types'
import { formatFileSize } from '@shared/utils'
import { IconInfoCircle } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import LazySlider from '@/components/common/LazySlider'
import { BackupImport } from '@/components/settings/BackupImport'
import { KeyStorageSection } from '@/components/settings/KeyStorageSection'
import { languageNameMap, languages } from '@/i18n/locales'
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
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/general')({
  component: RouteComponent,
})

export function RouteComponent() {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)

  return (
    <Stack p="md" gap="xl">
      <Title order={5}>{t('General Settings')}</Title>

      {/* Display Settings */}
      <Stack gap="md">
        <Title order={5}>{t('Display Settings')}</Title>

        {/* language */}
        <AdaptiveSelect
          maw={320}
          comboboxProps={{ withinPortal: true }}
          value={settings.language}
          data={languages.map((language) => ({
            value: language,
            label: languageNameMap[language],
            // style: language === 'ar' ? { fontFamily: 'Cairo, Arial, sans-serif' } : {},
          }))}
          label={t('Language')}
          styles={{
            label: {
              fontWeight: 400,
            },
          }}
          onChange={(val) => {
            if (val) {
              setSettings({
                language: val as Language,
              })
            }
          }}
        />

        {/* theme */}
        <AdaptiveSelect
          maw={320}
          comboboxProps={{ withinPortal: true, withArrow: true }}
          label={t('Theme')}
          styles={{
            label: {
              fontWeight: 400,
            },
          }}
          data={[
            { value: `${Theme.System}`, label: t('Follow System') },
            { value: `${Theme.Light}`, label: t('Light Mode') },
            { value: `${Theme.Dark}`, label: t('Dark Mode') },
          ]}
          value={`${settings.theme}`}
          onChange={(val) => {
            if (val) {
              setSettings({
                theme: parseInt(val),
              })
            }
          }}
        />

        {/* Font Size */}
        <Stack>
          <Text>{t('Font Size')}</Text>
          <LazySlider
            step={1}
            min={10}
            max={22}
            maw={320}
            marks={[
              {
                value: 14,
              },
            ]}
            value={settings.fontSize}
            onChange={(val) =>
              setSettings({
                fontSize: val,
              })
            }
          />
        </Stack>

        {/* Reply Font */}
        <Stack>
          <Text>{t('Reply Font')}</Text>
          <Radio.Group
            value={settings.messageFont ?? 'sans'}
            onChange={(val) => setSettings({ messageFont: val as 'sans' | 'serif' })}
          >
            <Flex gap="md">
              <Radio
                label={<span style={{ fontFamily: 'var(--rebox-font-sans)' }}>{t('Sans-serif')}</span>}
                value="sans"
              />
              <Radio
                label={<span style={{ fontFamily: 'var(--rebox-font-serif)' }}>{t('Serif')}</span>}
                value="serif"
              />
            </Flex>
          </Radio.Group>
          <Text size="xs" c="chatbox-tertiary">
            {t('Serif is easier to read in long replies.')}
          </Text>
        </Stack>

        {/* Startup Page */}
        <Stack>
          <Text>{t('Startup Page')}</Text>
          <Radio.Group
            value={settings.startupPage}
            defaultValue="home"
            onChange={(val) => setSettings({ startupPage: val as any })}
          >
            <Flex gap="md">
              <Radio label={t('Home Page')} value="home" />
              <Radio label={t('Last Session')} value="session" />
            </Flex>
          </Radio.Group>
        </Stack>
      </Stack>

      <Divider />

      {/* Network Proxy */}
      <Stack gap="xs">
        <Title order={5}>{t('Network Proxy')}</Title>
        <TextInput
          maw={320}
          placeholder="socks5://127.0.0.1:6153"
          value={settings.proxy}
          onChange={(e) =>
            setSettings({
              proxy: e.currentTarget.value,
            })
          }
        />
      </Stack>

      <Divider />

      {/* where the API keys are kept */}
      <KeyStorageSection />

      <Divider />

      {/* Data Recovery */}
      <DataRecoverySection />

      <Divider />

      {/* import and export data */}
      <ImportExportDataSection />

      <Divider />

      {/* Export Logs */}
      <ExportLogsSection />

      {/* Rebox: error reporting / analytics removed */}

      {/* others */}
      {platform.type === 'desktop' && (
        <>
          <Divider />

          <Stack gap="xl">
            <Switch
              label={t('Launch at system startup')}
              checked={settings.autoLaunch}
              onChange={(e) =>
                setSettings({
                  autoLaunch: e.currentTarget.checked,
                })
              }
            />
            <Switch
              label={t('Automatic updates')}
              checked={settings.autoUpdate}
              onChange={(e) =>
                setSettings({
                  autoUpdate: e.currentTarget.checked,
                })
              }
            />
            <Switch
              label={t('Background network requests')}
              checked={settings.backgroundNetwork !== false}
              description={t(
                'Rebox itself only checks GitHub for updates once a day and refreshes the model catalog from models.dev. When off, neither happens on its own: check for updates in About, refresh models with Fetch in the provider settings. Requests to the models you use are not affected.'
              )}
              onChange={(e) => setSettings({ backgroundNetwork: e.currentTarget.checked })}
            />
            <Switch
              label={t('Beta updates')}
              checked={settings.betaUpdate}
              onChange={(e) =>
                setSettings({
                  betaUpdate: e.currentTarget.checked,
                })
              }
            />
          </Stack>
        </>
      )}
    </Stack>
  )
}

const DataRecoverySection = () => {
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
    <Stack gap="md">
      <Stack gap="xxs">
        <Title order={5}>{t('Data Recovery')}</Title>
        <Text c="chatbox-tertiary">
          {t('If conversations are missing from the list, use this feature to scan and recover them from storage')}
        </Text>
      </Stack>
      <Button className="self-start" onClick={handleRecover} disabled={isRecovering} loading={isRecovering}>
        {isRecovering ? t('Recovering...') : t('Recover Conversation List')}
      </Button>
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
    </Stack>
  )
}

const ImportExportDataSection = () => {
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

  const [showStorageInfo, setShowStorageInfo] = useState(false)
  const [storagePersisted, setStoragePersisted] = useState<boolean>()
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimate>()
  const storageInfo = useMemo(
    () =>
      `Storage persisted: ${storagePersisted}; Storage Estimate: { quota: ${formatFileSize(storageEstimate?.quota || 0)}, usage: ${formatFileSize(storageEstimate?.usage || 0)} }`,
    [storagePersisted, storageEstimate]
  )
  useEffect(() => {
    if (window?.navigator?.storage) {
      window.navigator.storage.estimate?.().then((res) => setStorageEstimate(res))
      window.navigator.storage.persisted?.().then((p) => setStoragePersisted(p))
    }
  }, [])

  return (
    <>
      <Stack gap="md">
        <Title order={5} onDoubleClick={() => setShowStorageInfo(true)}>
          {t('Data Backup')}
        </Title>
        {showStorageInfo && (
          <Text size="xs" c="chatbox-tertiary">
            {storageInfo}
          </Text>
        )}
        {[
          { label: t('Settings'), value: ExportDataItem.Setting },
          { label: t('API KEY & License'), value: ExportDataItem.Key },
          { label: t('Chat History'), value: ExportDataItem.Conversations },
          { label: t('My Copilots'), value: ExportDataItem.Copilot },
          { label: t('Highlights, bookmarks and books'), value: ExportDataItem.Reading },
        ].map(({ label, value }) => (
          <Checkbox
            key={value}
            checked={exportItems.includes(value)}
            label={label}
            disabled={isLoading}
            onChange={(e) => {
              const checked = e.currentTarget.checked
              if (checked && !exportItems.includes(value)) {
                setExportItems([...exportItems, value])
              } else if (!checked) {
                setExportItems(exportItems.filter((v) => v !== value))
              }
            }}
          />
        ))}
        {archiveBridge && (
          <Checkbox
            checked={includeBlobs && exportItems.includes(ExportDataItem.Conversations)}
            label={
              blobsInfo
                ? t('Attachments and generated images ({{count}} files, {{size}})', {
                    count: blobsInfo.count,
                    size: formatFileSize(blobsInfo.bytes),
                  })
                : t('Attachments and generated images')
            }
            disabled={isLoading || !exportItems.includes(ExportDataItem.Conversations)}
            onChange={(e) => setIncludeBlobs(e.currentTarget.checked)}
          />
        )}
        <Button className="self-start" onClick={onExport} disabled={isLoading} loading={isExporting}>
          {isExporting ? t('Exporting...') : t('Export Selected Data')}
        </Button>
        {exportItems.includes(ExportDataItem.Key) && (
          <Text size="xs" c="chatbox-warning">
            {t('API keys are saved in the file as plain text. Keep it private.')}
          </Text>
        )}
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

      <Divider />

      <ConfigBackupsSection />

      <Divider />

      <Stack gap="lg">
        <Stack gap="xxs">
          <Title order={5}>{t('Data Restore')}</Title>
          <Text c="chatbox-tertiary">
            {t('Upon import, changes will take effect immediately and existing data will be overwritten')}
          </Text>
        </Stack>
        <BackupImport disabled={isExporting} onBusyChange={setIsImporting} />
      </Stack>

      {platform.type === 'desktop' && (
        <>
          <Divider />
          <Stack gap="xs">
            <Title order={5}>{t('Welcome setup')}</Title>
            <Text c="chatbox-tertiary">
              {t('The short setup of the first start: keys, a model, the offline resources. Run it again any time.')}
            </Text>
            <div>
              <Button variant="light" onClick={() => void router.navigate({ to: '/welcome' })}>
                {t('Run the welcome setup')}
              </Button>
            </div>
          </Stack>
        </>
      )}
    </>
  )
}

/** The automatic copies of the settings the app keeps by itself, with a restore */
const ConfigBackupsSection = () => {
  const { t } = useTranslation()
  const [backups, setBackups] = useState<ConfigBackupInfo[] | null>(null)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || !platform.configBackupsList) return
    platform
      .configBackupsList()
      .then(setBackups)
      .catch(() => setBackups([]))
  }, [open])

  if (!platform.configBackupsList) return null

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
      <Stack gap="xxs">
        <Title order={5}>{t('Automatic copies of settings')}</Title>
        <Text c="chatbox-tertiary">
          {t(
            'Rebox keeps copies of your settings and My Copilots by itself (every few hours, up to 30 days). Chats are not in them. Use Export for chats.'
          )}
        </Text>
      </Stack>
      {!open ? (
        <Button className="self-start" variant="light" onClick={() => setOpen(true)}>
          {t('Show copies')}
        </Button>
      ) : (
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
      )}
    </Stack>
  )
}

const ExportLogsSection = () => {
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

  const handleClearLogs = async () => {
    try {
      await platform.clearLogs()
      setExportResult({ success: true })
    } catch (error) {
      console.error('Failed to clear logs:', error)
    }
  }

  return (
    <Stack gap="md">
      <Stack gap="xxs">
        <Title order={5}>{t('Diagnostic Logs')}</Title>
        <Text c="chatbox-tertiary">
          {t(
            'Export application logs for troubleshooting. These logs may be requested by support to help diagnose issues.'
          )}
        </Text>
      </Stack>
      <Flex gap="md">
        <Button variant="primary" onClick={handleExportLogs} disabled={isExporting} loading={isExporting}>
          {isExporting ? t('Exporting...') : t('Export Logs')}
        </Button>
        {/* <Button variant="subtle" color="red" onClick={handleClearLogs} disabled={isExporting}>
          {t('Clear Logs')}
        </Button> */}
      </Flex>
      {exportResult && !exportResult.success && (
        <Alert className="self-start" variant="light" color="red" title={t('Export failed')} icon={<IconInfoCircle />}>
          <Text size="sm">{exportResult.error || t('Unknown error')}</Text>
        </Alert>
      )}
    </Stack>
  )
}
