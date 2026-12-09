import { Button, Group, Text } from '@mantine/core'
import type { FilesUndoInfo, FilesUndoStatus } from '@shared/mcp-files'
import { IconArrowBackUp } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import platform from '@/platform'

/**
 * "Revert" for a Files tool call that changed a file (or, for a script, several); only while a file
 * is as the call left it
 */
export const RevertFileChange: FC<{ undo: FilesUndoInfo | FilesUndoInfo[] }> = ({ undo }) => {
  const { t } = useTranslation()
  const list = Array.isArray(undo) ? undo : [undo]
  const key = list.map((u) => u.id).join(',')
  const [statuses, setStatuses] = useState<Record<string, FilesUndoStatus> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids are the dependency; `list` is rebuilt on every render
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const entries = await Promise.all(
        list.map(async (u) => [u.id, (await platform.filesUndoStatus?.(u.id)) ?? 'expired'] as const)
      )
      if (!cancelled) setStatuses(Object.fromEntries(entries))
    }
    load().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [key])

  if (!platform.filesRevert || statuses === null) return null

  const available = list.filter((u) => statuses[u.id] === 'available')
  const count = (status: FilesUndoStatus) => list.filter((u) => statuses[u.id] === status).length

  const revert = async () => {
    setBusy(true)
    setError(null)
    try {
      const failures: string[] = []
      // the last change first: a later one may rest on an earlier one
      for (const u of [...available].reverse()) {
        const result = await platform.filesRevert?.(u.id)
        if (!result?.ok) failures.push(result?.error ?? t('Could not revert the change'))
      }
      if (failures.length) setError(failures[0])
      const entries = await Promise.all(
        list.map(async (u) => [u.id, (await platform.filesUndoStatus?.(u.id)) ?? 'expired'] as const)
      )
      setStatuses(Object.fromEntries(entries))
    } finally {
      setBusy(false)
    }
  }

  let note: string | null = null
  if (list.length === 1) {
    const status = statuses[list[0].id]
    note =
      status === 'reverted'
        ? t('Reverted: the file is back as it was before this call.')
        : status === 'changed'
          ? t('The file has changed since; it can no longer be reverted.')
          : status === 'expired'
            ? t('The saved copy is gone; it can no longer be reverted.')
            : null
  } else {
    const reverted = count('reverted')
    const blocked = count('changed') + count('expired')
    const parts: string[] = []
    if (reverted) parts.push(t('{{count}} files reverted', { count: reverted }))
    if (blocked)
      parts.push(
        t('{{count}} can no longer be reverted (changed since, or the saved copy is gone)', { count: blocked })
      )
    note = parts.length ? parts.join('; ') : null
  }

  return (
    <Group gap="xs" wrap="wrap">
      {available.length > 0 && (
        <Button
          size="compact-xs"
          variant="light"
          color="chatbox-gray"
          leftSection={<IconArrowBackUp size={13} />}
          loading={busy}
          onClick={revert}
        >
          {list.length === 1 ? t('Revert change') : t('Revert {{count}} changes', { count: available.length })}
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
