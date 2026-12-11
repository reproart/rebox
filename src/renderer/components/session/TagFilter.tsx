import { ActionIcon, Badge, Button, Flex, Popover, Text, Tooltip } from '@mantine/core'
import { tagCounts } from '@shared/tags'
import { IconHash, IconX } from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNotes } from '@/hooks/useNotes'
import { useAllSessionMeta } from '@/stores/chatStore'
import { useUIStore } from '@/stores/uiStore'

/**
 * The `#` button next to search: the tags of all chat names with how many chats carry each, to choose any number of
 * them. Every chosen tag narrows the list (a chat must have all of them). See shared/tags.ts.
 */
export function TagFilterButton() {
  const { t } = useTranslation()
  const [opened, setOpened] = useState(false)
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggle = useUIStore((s) => s.toggleTagFilter)
  const clear = useUIStore((s) => s.setTagFilter)
  const all = useAllSessionMeta(opened)
  const { notes } = useNotes()
  // the count is of chats and notes together: the filter narrows both
  const tags = useMemo(
    () => (all ? tagCounts([...all.filter((s) => !s.hidden).map((s) => s.name), ...notes.map((n) => n.text)]) : []),
    [all, notes]
  )

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" width={260} withArrow>
      <Popover.Target>
        <Tooltip label={t('Filter by tag')} openDelay={1000} withArrow disabled={opened}>
          <ActionIcon
            variant="subtle"
            color={tagFilter.length > 0 ? 'chatbox-brand' : 'chatbox-tertiary'}
            size={20}
            aria-label={t('Filter by tag') ?? 'Filter by tag'}
            onClick={() => setOpened((v) => !v)}
          >
            <IconHash />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Flex justify="space-between" align="center" mb={6}>
          <Text size="xs" fw={600}>
            {t('Tags')}
          </Text>
          {tagFilter.length > 0 && (
            <Button size="compact-xs" variant="subtle" onClick={() => clear([])}>
              {t('Clear')}
            </Button>
          )}
        </Flex>
        {tags.length === 0 ? (
          <Text size="xs" c="chatbox-tertiary">
            {t('Write a tag in a chat name, like "Sales report #work", and it appears here.')}
          </Text>
        ) : (
          <Flex gap={6} wrap="wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {tags.map(({ tag, count }) => {
              const on = tagFilter.includes(tag)
              return (
                <Badge
                  key={tag}
                  variant={on ? 'filled' : 'light'}
                  color="chatbox-brand"
                  className="cursor-pointer normal-case"
                  style={{ textTransform: 'none' }}
                  onClick={() => toggle(tag)}
                >
                  #{tag} · {count}
                </Badge>
              )
            })}
          </Flex>
        )}
        {tagFilter.length > 0 && (
          <Text size="xs" c="chatbox-tertiary" mt={8}>
            {t('Chats and notes that have all the chosen tags.')}
          </Text>
        )}
      </Popover.Dropdown>
    </Popover>
  )
}

/** A row under the header with the chosen tags, each with a cross, so that a filter is never forgotten */
export function ActiveTagFilter() {
  const { t } = useTranslation()
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggle = useUIStore((s) => s.toggleTagFilter)
  const clear = useUIStore((s) => s.setTagFilter)
  if (tagFilter.length === 0) return null
  return (
    <Flex gap={4} wrap="wrap" align="center" px="sm" pb={4}>
      {tagFilter.map((tag) => (
        <Badge
          key={tag}
          variant="light"
          color="chatbox-brand"
          style={{ textTransform: 'none' }}
          rightSection={
            <IconX
              size={10}
              className="cursor-pointer"
              aria-label={t('Remove') ?? 'Remove'}
              onClick={() => toggle(tag)}
            />
          }
        >
          #{tag}
        </Badge>
      ))}
      <Button size="compact-xs" variant="subtle" onClick={() => clear([])}>
        {t('Clear')}
      </Button>
    </Flex>
  )
}
