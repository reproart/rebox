import { ActionIcon, Flex, Indicator, Menu, SegmentedControl, Text, TextInput, Title, Tooltip } from '@mantine/core'
import { IconCheck, IconPlus, IconSearch, IconTag, IconViewportNarrow, IconViewportWide } from '@tabler/icons-react'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useIsLargeScreen, useIsSmallScreen } from '@/hooks/useScreenChange'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'
import { BRAND } from '@shared/brand'

/** The last part of a folder path: how the folder is called on the switch */
export function folderLabel(folder: string): string {
  return (
    folder
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || folder
  )
}

/** The tags to choose from; one that is chosen but in no note stays (with 0), so that it can be taken off */
export function withChosenTags(counts: { tag: string; count: number }[], tagFilter: string[]) {
  const known = new Set(counts.map((c) => c.tag))
  const chosen = new Set(tagFilter.map((x) => x.toLowerCase()))
  return [
    ...counts.map((c) => ({ ...c, chosen: chosen.has(c.tag) })),
    ...[...chosen].filter((x) => !known.has(x)).map((tag) => ({ tag, count: 0, chosen: true })),
  ]
}

/** The page's name, "+" for a new note, and, when a notes folder is chosen, the switch between it and the app's notes */
export function NotesTitle(props: { onNew: () => void }) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const folder = useSettingsStore((s) => s.notesFolder)
  const source = useUIStore((s) => s.notesSource)
  const setSource = useUIStore((s) => s.setNotesSource)
  const hasFolder = platform.type === 'desktop' && !!folder?.trim()
  return (
    <Flex align="center" gap="xs">
      <Title order={4} fz={!isSmallScreen ? 18 : undefined}>
        {t('Notes')}
      </Title>
      <Tooltip label={t('New note')} withArrow>
        <ActionIcon
          variant="light"
          size={26}
          radius="sm"
          className="controls"
          aria-label={t('New note') ?? 'New note'}
          onClick={props.onNew}
        >
          <ScalableIcon icon={IconPlus} size={16} strokeWidth={2} />
        </ActionIcon>
      </Tooltip>
      {hasFolder && (
        <SegmentedControl
          size="xs"
          className="controls"
          aria-label={t('Notes source') ?? 'Notes source'}
          value={source}
          onChange={(v) => setSource(v === 'folder' ? 'folder' : 'rebox')}
          data={[
            { label: BRAND.name, value: 'rebox' },
            { label: folderLabel(folder ?? ''), value: 'folder' },
          ]}
        />
      )}
    </Flex>
  )
}

/** Search, the tags of the notes and the width of the text: the controls of a chat's title bar */
export function NotesControls(props: {
  query: string
  setQuery: (q: string) => void
  searching: boolean
  setSearching: (on: boolean) => void
  tagList: { tag: string; count: number; chosen: boolean }[]
  extra?: ReactNode
}) {
  const { t } = useTranslation()
  const isLargeScreen = useIsLargeScreen()
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggleTagFilter = useUIStore((s) => s.toggleTagFilter)
  const setTagFilter = useUIStore((s) => s.setTagFilter)
  const widthFull = useUIStore((s) => s.widthFull)
  const setWidthFull = useUIStore((s) => s.setWidthFull)
  const { query, setQuery, searching, setSearching, tagList } = props
  return (
    <Flex align="center" gap={4} className="controls">
      {searching && (
        <TextInput
          size="xs"
          w={220}
          autoFocus
          value={query}
          placeholder={t('Search notes') ?? ''}
          aria-label={t('Search notes') ?? 'Search notes'}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('')
              setSearching(false)
            }
          }}
        />
      )}
      <Tooltip label={t('Search')} withArrow>
        <ActionIcon
          variant="subtle"
          size={26}
          color="chatbox-tertiary"
          aria-label={t('Search notes') ?? 'Search notes'}
          aria-pressed={searching}
          onClick={() => {
            if (searching) setQuery('')
            setSearching(!searching)
          }}
        >
          <ScalableIcon icon={IconSearch} size={18} strokeWidth={1.5} />
        </ActionIcon>
      </Tooltip>
      {props.extra}
      {/* the tags of the notes, to choose from: the filter is the one of the sidebar's tag list (chats and notes alike) */}
      <Menu shadow="md" width={240} position="bottom-end" closeOnItemClick={false}>
        <Menu.Target>
          <Tooltip label={t('Tags')} withArrow>
            <Indicator label={tagFilter.length} size={14} offset={4} disabled={tagFilter.length === 0}>
              <ActionIcon variant="subtle" size={26} color="chatbox-tertiary" aria-label={t('Tags') ?? 'Tags'}>
                <ScalableIcon icon={IconTag} size={18} strokeWidth={1.5} />
              </ActionIcon>
            </Indicator>
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown mah={360} className="overflow-y-auto">
          {tagList.length === 0 ? (
            <Menu.Label>{t('No tags in the notes yet.')}</Menu.Label>
          ) : (
            tagList.map((entry) => (
              <Menu.Item
                key={entry.tag}
                onClick={() => toggleTagFilter(entry.tag)}
                leftSection={
                  entry.chosen ? (
                    <ScalableIcon icon={IconCheck} size={14} />
                  ) : (
                    <span className="inline-block w-[14px]" />
                  )
                }
                rightSection={
                  <Text size="xs" c="chatbox-tertiary">
                    {entry.count}
                  </Text>
                }
              >
                #{entry.tag}
              </Menu.Item>
            ))
          )}
          {tagFilter.length > 0 && (
            <>
              <Menu.Divider />
              <Menu.Item onClick={() => setTagFilter([])}>{t('Clear the filter')}</Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
      {isLargeScreen && (
        <ActionIcon
          variant="subtle"
          size={26}
          color="chatbox-tertiary"
          aria-label={t('Text width') ?? 'Text width'}
          onClick={() => setWidthFull(!widthFull)}
        >
          <ScalableIcon icon={widthFull ? IconViewportNarrow : IconViewportWide} size={18} strokeWidth={1.5} />
        </ActionIcon>
      )}
    </Flex>
  )
}

export const useChosenTagList = (counts: { tag: string; count: number }[]) => {
  const tagFilter = useUIStore((s) => s.tagFilter)
  return useMemo(() => withChosenTags(counts, tagFilter), [counts, tagFilter])
}
