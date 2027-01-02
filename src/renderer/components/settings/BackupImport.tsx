import { Alert, Button, FileButton, Flex, Stack, Text } from '@mantine/core'
import { IconInfoCircle } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  applyImport,
  ImportError,
  type ImportPlan,
  type PreparedImport,
  parseUndoLog,
  prepareImport,
  undoImport,
} from '@/packages/backup/import'
import { getImportDeps } from '@/packages/backup/platform-bridge'
import platform from '@/platform'
import storage from '@/storage'
import { getMetaStorage } from '@/stores/chatStore'
import { migrateOnData } from '@/stores/migration'

/**
 * Data Restore: pick a backup (a zip with attachments, or a JSON file from an older version),
 * see what it would change, confirm. Nothing is written before the confirmation, and a failure
 * puts the profile back (see packages/backup/import.ts). "Undo last import" plays the same log.
 */

interface Preview {
  prepared: PreparedImport
  archivePath: string | null
  exportedAt?: string
  skippedInFile: number
}

async function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('not text')))
    reader.onerror = () => reject(reader.error ?? new Error('Cannot read the file'))
    reader.readAsText(file)
  })
}

export const BackupImport: FC<{ disabled?: boolean; onBusyChange?: (busy: boolean) => void }> = ({
  disabled,
  onBusyChange,
}) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [undoAt, setUndoAt] = useState<string | null>(null)
  const [confirmUndo, setConfirmUndo] = useState(false)

  const setBusyBoth = (value: boolean) => {
    setBusy(value)
    onBusyChange?.(value)
  }

  useEffect(() => {
    platform
      .backupUndoLoad?.()
      .then((json) => setUndoAt(parseUndoLog(json)?.createdAt ?? null))
      .catch(() => undefined)
  }, [])

  const onPick = async (file: File | null) => {
    if (!file || busy) return
    setBusyBoth(true)
    setError('')
    setPreview(null)
    try {
      let text: string
      let archivePath: string | null = null
      let blobs = 0
      if (file.name.toLowerCase().endsWith('.zip')) {
        const path = platform.getLocalFilePath(file)
        if (!path || !platform.backupInspect) throw new ImportError(t('This archive cannot be opened here'))
        const inspected = await platform.backupInspect(path)
        if (!inspected.ok) throw new ImportError(inspected.error)
        text = inspected.data
        archivePath = path
        blobs = Object.keys(inspected.manifest.blobs).length
      } else {
        text = await readText(file)
      }
      let data: Record<string, unknown>
      try {
        data = JSON.parse(text)
      } catch {
        throw new ImportError(t('Import failed, unsupported data format'))
      }
      // an older backup is brought to the current data format first, in memory
      await migrateOnData(
        {
          getData: (key, defaultValue) => Promise.resolve((data[key] as never) ?? defaultValue),
          setData: (key, value) => {
            data[key] = value
            return Promise.resolve()
          },
          setAll: (all) => {
            Object.assign(data, all)
            return Promise.resolve()
          },
        },
        false
      )
      const meta = await getMetaStorage()
      const prepared = await prepareImport(
        data,
        { getAllKeys: () => storage.getAllKeys(), hasChat: async (id) => !!(await meta.getById(id)) },
        blobs
      )
      setPreview({
        prepared,
        archivePath,
        exportedAt: typeof data.__exported_at === 'string' ? data.__exported_at : undefined,
        skippedInFile: Array.isArray(data.__skipped) ? data.__skipped.length : 0,
      })
    } catch (e) {
      setError(e instanceof ImportError ? e.message : String(t('Import failed, unsupported data format')))
      console.error('Import check failed:', e)
    } finally {
      setBusyBoth(false)
    }
  }

  const onConfirm = async () => {
    if (!preview || busy) return
    setBusyBoth(true)
    setError('')
    try {
      const deps = await getImportDeps(preview.archivePath)
      const outcome = await applyImport(preview.prepared, deps)
      if (outcome.ok) {
        platform.relaunch() // the restart makes it take effect
        return
      }
      setPreview(null)
      setError(
        outcome.rolledBack
          ? String(t('The restore failed and nothing was changed: {{error}}', { error: outcome.error }))
          : String(
              t(
                'The restore failed and could not be fully reverted ({{error}}). Use "Undo last import" in this section.',
                { error: [outcome.error, ...outcome.rollbackErrors].join('; ') }
              )
            )
      )
      setUndoAt((await platform.backupUndoLoad?.().then((j) => parseUndoLog(j)?.createdAt ?? null)) ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyBoth(false)
    }
  }

  const onUndo = async () => {
    setBusyBoth(true)
    setError('')
    try {
      const log = parseUndoLog((await platform.backupUndoLoad?.()) ?? null)
      if (!log) throw new Error(String(t('Nothing to undo')))
      const errors = await undoImport(log, await getImportDeps(null))
      if (errors.length) throw new Error(errors.join('; '))
      await platform.backupUndoClear?.()
      platform.relaunch()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusyBoth(false)
    }
  }

  return (
    <Stack gap="sm">
      <FileButton accept=".zip,.json,application/zip,application/json" onChange={onPick} disabled={disabled || busy}>
        {(props) => (
          <Button
            {...props}
            className="self-start"
            variant="light"
            disabled={disabled || busy}
            loading={busy && !preview}
          >
            {busy && !preview ? t('Checking...') : t('Import and Restore')}
          </Button>
        )}
      </FileButton>

      {error && (
        <Alert variant="light" color="yellow" title={t('Restore')} icon={<IconInfoCircle />}>
          {error}
        </Alert>
      )}

      {preview && (
        <Alert variant="light" color="blue" title={t('This will be restored')} icon={<IconInfoCircle />}>
          <Stack gap={4}>
            <PreviewLines plan={preview.prepared.plan} />
            {preview.exportedAt && (
              <Text size="xs" c="chatbox-tertiary">
                {t('Backup made {{date}}', { date: new Date(preview.exportedAt).toLocaleString() })}
              </Text>
            )}
            {preview.skippedInFile > 0 && (
              <Text size="xs" c="chatbox-warning">
                {t('{{count}} item(s) could not be read when this backup was made', { count: preview.skippedInFile })}
              </Text>
            )}
            <Text size="xs" c="chatbox-tertiary">
              {t(
                'Knowledge bases, ZIM libraries and models are not touched. What is replaced is saved first, so you can undo the restore. Rebox restarts afterwards.'
              )}
            </Text>
            <Flex gap="sm" mt="xs">
              <Button size="xs" onClick={onConfirm} loading={busy}>
                {t('Restore')}
              </Button>
              <Button size="xs" variant="default" onClick={() => setPreview(null)} disabled={busy}>
                {t('Cancel')}
              </Button>
            </Flex>
          </Stack>
        </Alert>
      )}

      {undoAt && !preview && (
        <Flex align="center" gap="sm" wrap="wrap">
          {confirmUndo ? (
            <>
              <Text size="sm">{t('Put back what the import replaced?')}</Text>
              <Button size="xs" color="red" onClick={onUndo} loading={busy}>
                {t('Undo')}
              </Button>
              <Button size="xs" variant="default" onClick={() => setConfirmUndo(false)} disabled={busy}>
                {t('Cancel')}
              </Button>
            </>
          ) : (
            <Button size="xs" variant="default" onClick={() => setConfirmUndo(true)} disabled={disabled || busy}>
              {t('Undo last import ({{date}})', { date: new Date(undoAt).toLocaleString() })}
            </Button>
          )}
        </Flex>
      )}
    </Stack>
  )
}

const PreviewLines: FC<{ plan: ImportPlan }> = ({ plan }) => {
  const { t } = useTranslation()
  const lines: string[] = []
  if (plan.settings) lines.push(t('Settings (replaced)'))
  if (plan.copilots) lines.push(t('My Copilots (replaced)'))
  if (plan.reading) lines.push(t('Highlights, bookmarks and books (added to yours)'))
  const { newIds, replacedIds } = plan.chats
  if (newIds.length + replacedIds.length > 0) {
    lines.push(
      t('Chats: {{newCount}} new, {{replaced}} replaced', { newCount: newIds.length, replaced: replacedIds.length })
    )
  }
  if (plan.blobs > 0) lines.push(t('Attachments and images: {{count}}', { count: plan.blobs }))
  if (plan.damaged.length > 0)
    lines.push(t('{{count}} damaged chat(s) will be skipped', { count: plan.damaged.length }))
  if (plan.dropped.length > 0)
    lines.push(t('{{count}} unknown item(s) in the file will be ignored', { count: plan.dropped.length }))
  return (
    <>
      {lines.map((line) => (
        <Text key={line} size="sm">
          {line}
        </Text>
      ))}
    </>
  )
}
