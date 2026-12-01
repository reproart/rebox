import { Button, Group, Text } from '@mantine/core'
import type { FilesUndoInfo, FilesUndoStatus } from '@shared/mcp-files'
import { IconArrowBackUp } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import platform from '@/platform'

/** "Revert" for a Files tool call that changed a file; only while the file is as the call left it */
export const RevertFileChange: FC<{ undo: FilesUndoInfo }> = ({ undo }) => {
  const { t } = useTranslation()
  const [status, setStatus] = useState<FilesUndoStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    platform
      .filesUndoStatus?.(undo.id)
      .then((s) => {
        if (!cancelled) setStatus(s)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [undo.id])

  if (!platform.filesRevert || status === null) return null

  const revert = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await platform.filesRevert?.(undo.id)
      if (result?.ok) setStatus('reverted')
      else {
        setError(result?.error ?? t('Could not revert the change'))
        setStatus((await platform.filesUndoStatus?.(undo.id)) ?? status)
      }
    } finally {
      setBusy(false)
    }
  }

  const note =
    status === 'reverted'
      ? t('Reverted: the file is back as it was before this call.')
      : status === 'changed'
        ? t('The file has changed since; it can no longer be reverted.')
        : status === 'expired'
          ? t('The saved copy is gone; it can no longer be reverted.')
          : null

  return (
    <Group gap="xs" wrap="wrap">
      {status === 'available' && (
        <Button
          size="compact-xs"
          variant="light"
          color="chatbox-gray"
          leftSection={<IconArrowBackUp size={13} />}
          loading={busy}
          onClick={revert}
        >
          {t('Revert change')}
        </Button>
      )}
      {note && (
        <Text size="xs" c="chatbox-tertiary">
          {note}
        </Text>
      )}
      {error && (
        <Text size="xs" c="chatbox-error">
          {error}
        </Text>
      )}
    </Group>
  )
}
