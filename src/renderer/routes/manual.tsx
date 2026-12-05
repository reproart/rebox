import { Box, Flex, ScrollArea, Stack, Text, TextInput, UnstyledButton } from '@mantine/core'
import { IconSearch } from '@tabler/icons-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Page from '@/components/layout/Page'
import Markdown from '@/components/Markdown'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { findPage, MANUAL, manualLanguage, searchManual } from '@/manual'
import { useLanguage } from '@/stores/settingsStore'

export const Route = createFileRoute('/manual')({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>): { page?: string } => ({
    page: typeof search.page === 'string' ? search.page : undefined,
  }),
})

function RouteComponent() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { page: pageId } = Route.useSearch()
  const language = manualLanguage(useLanguage())
  const isSmallScreen = useIsSmallScreen()
  const [query, setQuery] = useState('')
  const scroller = useRef<HTMLDivElement>(null)

  const page = findPage(pageId)
  const hits = useMemo(() => searchManual(query, language), [query, language])
  const searching = query.trim().length > 1

  // a new page opens at its top
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page id is the trigger
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [page.id])

  const open = (id: string) => {
    void navigate({ to: '/manual', search: { page: id } })
  }

  const nav = (
    <Stack gap={2} w={isSmallScreen ? '100%' : 230} className="flex-shrink-0">
      <TextInput
        size="xs"
        mb="xs"
        placeholder={t('Search the manual') ?? ''}
        leftSection={<IconSearch size={14} />}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {searching ? (
        hits.length === 0 ? (
          <Text size="xs" c="chatbox-tertiary" px="xs">
            {t('Nothing found')}
          </Text>
        ) : (
          hits.map((hit) => (
            <UnstyledButton
              key={hit.id}
              onClick={() => {
                open(hit.id)
                setQuery('')
              }}
              className="rounded-md px-2 py-1 hover:bg-chatbox-background-secondary"
            >
              <Text size="sm" fw={600}>
                {hit.title}
              </Text>
              <Text size="xs" c="chatbox-tertiary" lineClamp={2}>
                {hit.snippet}
              </Text>
            </UnstyledButton>
          ))
        )
      ) : (
        MANUAL.map((p) => (
          <UnstyledButton
            key={p.id}
            onClick={() => open(p.id)}
            className={`rounded-md px-2 py-1.5 text-sm ${p.id === page.id ? 'bg-chatbox-background-secondary font-semibold' : 'hover:bg-chatbox-background-secondary'}`}
          >
            {p.title[language]}
          </UnstyledButton>
        ))
      )}
    </Stack>
  )

  return (
    <Page title={t('Manual')}>
      <Flex direction={isSmallScreen ? 'column' : 'row'} gap="lg" h="100%" p="md" style={{ minHeight: 0 }}>
        {nav}
        <ScrollArea flex={1} viewportRef={scroller} type="auto">
          <Box
            maw={820}
            pb="xl"
            className="msg-content [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-chatbox-border-primary [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_td]:border-b [&_td]:border-chatbox-border-primary [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_td:first-child]:whitespace-nowrap [&_th:first-child]:whitespace-nowrap [&_table]:block [&_table]:overflow-x-auto [&_blockquote]:my-3 [&_blockquote]:border-l-4 [&_blockquote]:border-chatbox-border-primary [&_blockquote]:pl-3 [&_blockquote]:text-chatbox-tertiary [&_h2]:mt-6 [&_h3]:mt-4"
          >
            <Markdown
              enableMermaidRendering={false}
              hiddenCodeCopyButton
              onInternalLink={(href) => open(href.replace(/^#/, ''))}
            >
              {page.text[language]}
            </Markdown>
          </Box>
        </ScrollArea>
      </Flex>
    </Page>
  )
}
