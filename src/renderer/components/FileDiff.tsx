import { Box, Group, Text } from '@mantine/core'
import { structuredPatch } from 'diff'
import { type FC, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

/** Lines shown at most; a huge new file is cut, with the rest counted */
const MAX_LINES = 1500

type Row = { kind: 'add' | 'del' | 'ctx'; text: string; oldNo?: number; newNo?: number } | { kind: 'gap' }

export function diffRows(before: string, after: string): { rows: Row[]; added: number; removed: number } {
  const patch = structuredPatch('', '', before, after, '', '', { context: 3 })
  const rows: Row[] = []
  let added = 0
  let removed = 0
  patch.hunks.forEach((hunk, h) => {
    if (h > 0 || hunk.oldStart > 1) rows.push({ kind: 'gap' })
    let oldNo = hunk.oldStart
    let newNo = hunk.newStart
    for (const line of hunk.lines) {
      const sign = line[0]
      const text = line.slice(1)
      if (sign === '+') {
        rows.push({ kind: 'add', text, newNo: newNo++ })
        added++
      } else if (sign === '-') {
        rows.push({ kind: 'del', text, oldNo: oldNo++ })
        removed++
      } else if (sign === ' ') {
        rows.push({ kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ })
      }
      // "\ No newline at end of file" is left out
    }
  })
  return { rows, added, removed }
}

const background = {
  add: 'color-mix(in srgb, var(--chatbox-tint-success) 14%, transparent)',
  del: 'color-mix(in srgb, var(--chatbox-tint-error) 14%, transparent)',
  ctx: undefined,
}

const numberStyle = {
  width: '3.5em',
  flexShrink: 0,
  textAlign: 'right' as const,
  paddingRight: 6,
  color: 'var(--chatbox-tertiary)',
  userSelect: 'none' as const,
}

/** A line diff of a text file: changed lines with 3 lines of context, line numbers of both versions */
export const FileDiff: FC<{ before: string | null; after: string; maxHeight?: string | number }> = ({
  before,
  after,
  maxHeight = '50vh',
}) => {
  const { t } = useTranslation()
  const { rows, added, removed } = useMemo(() => diffRows(before ?? '', after), [before, after])
  const shown = rows.slice(0, MAX_LINES)

  return (
    <Box>
      <Group gap="xs" mb={4}>
        <Text size="xs" c="chatbox-tertiary">
          {before === null ? t('New file') : t('Changes')}
        </Text>
        <Text size="xs" c="chatbox-success" ff="monospace">
          +{added}
        </Text>
        <Text size="xs" c="chatbox-error" ff="monospace">
          −{removed}
        </Text>
      </Group>
      {rows.length === 0 ? (
        <Text size="xs" c="chatbox-tertiary">
          {t('No changes: the file already has this content.')}
        </Text>
      ) : (
        <Box
          className="text-xs"
          style={{
            maxHeight,
            overflow: 'auto',
            fontFamily: 'var(--mantine-font-family-monospace)',
            fontVariantLigatures: 'none',
            border: '1px solid var(--chatbox-border-primary)',
            borderRadius: 'var(--mantine-radius-sm)',
          }}
        >
          {shown.map((row, i) =>
            row.kind === 'gap' ? (
              <Box
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
                key={i}
                px={6}
                style={{ color: 'var(--chatbox-tertiary)', background: 'var(--chatbox-background-gray-secondary)' }}
              >
                ⋯
              </Box>
            ) : (
              <Box
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
                key={i}
                style={{ display: 'flex', background: background[row.kind], minWidth: 'fit-content' }}
              >
                <span style={numberStyle}>{row.oldNo ?? ''}</span>
                <span style={numberStyle}>{row.newNo ?? ''}</span>
                <span style={{ width: '1.2em', flexShrink: 0, userSelect: 'none' }}>
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
                </span>
                <span style={{ whiteSpace: 'pre' }}>{row.text || ' '}</span>
              </Box>
            )
          )}
          {rows.length > shown.length && (
            <Box px={6} style={{ color: 'var(--chatbox-tertiary)' }}>
              {t('… and {{count}} more lines', { count: rows.length - shown.length })}
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}
