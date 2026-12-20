import { ActionIcon, Button, Flex, Loader, ScrollArea, Text, TextInput, Tooltip } from '@mantine/core'
import { IconExternalLink, IconFileText, IconLink, IconSearch, IconWorld, IconX } from '@tabler/icons-react'
import { type FC, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { parseLinkTool } from '@/packages/model-calls/toolsets/web-search'
import { webSearchExecutor } from '@/packages/web-search'
import platform from '@/platform'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'
import {
  browserSearchUrl,
  domainOf,
  isOnlyMenus,
  linkMarkdown,
  realLink,
  sourceExcerpt,
  withoutMenus,
} from '@/utils/selection-search'

type Hit = { title: string; link: string; snippet: string }

/** How much of a page "Add the text" brings into the input box */
const EXCERPT_CHARS = 3000

/**
 * "Search" next to a selection in a message: the words are looked up with the search provider of Settings → Web Search,
 * and the user picks what goes into the input box: a link, or an excerpt of the page. The model is not asked, so no
 * tokens are spent; what the user adds is what the model gets.
 */
export const SelectionSearchPanel: FC = () => {
  const { t } = useTranslation()
  const request = useUIStore((s) => s.selectionSearch)
  const close = useUIStore((s) => s.closeSelectionSearch)
  const setQuote = useUIStore((s) => s.setQuote)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  const run = useCallback(async (text: string) => {
    const q = text.trim()
    if (!q) return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setBusy(true)
    setError(null)
    try {
      const res = await webSearchExecutor({ query: q }, { abortSignal: controller.signal })
      if (controller.signal.aborted) return
      // the real address of each result, not the search engine's redirect
      setHits((res.searchResults as Hit[]).map((h) => ({ ...h, link: realLink(h.link) })))
    } catch (e) {
      if (controller.signal.aborted) return
      setHits([])
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (abort.current === controller) setBusy(false)
    }
  }, [])

  // a new request (another selection) starts a new search
  const nonce = request?.nonce
  // biome-ignore lint/correctness/useExhaustiveDependencies: the request is the trigger
  useEffect(() => {
    if (!request) return
    setQuery(request.query)
    setHits(null)
    void run(request.query)
  }, [nonce])
  useEffect(() => () => abort.current?.abort(), [])

  if (!request) return null

  const addLink = (hit: Hit) => {
    setQuote(linkMarkdown(hit.title, hit.link))
    toastActions.add(t('Link added to the message'), 1500)
  }
  const addText = async (hit: Hit) => {
    setReading(hit.link)
    try {
      const page = (await parseLinkTool.execute?.({ url: hit.link, maxLength: EXCERPT_CHARS }, {} as never)) as
        | { title?: string; content: string; truncated?: boolean }
        | undefined
      if (!page?.content?.trim()) throw new Error(t('The page has no text to read.') ?? '')
      if (isOnlyMenus(page.content)) {
        // the page's text is drawn by scripts or is a video: only the menus of the site came: the snippet of the search
        // result says more than they do
        setQuote(
          sourceExcerpt({ title: page.title || hit.title, url: hit.link, content: hit.snippet, truncated: false })
        )
        toastActions.add(t('The text of the page could not be read: the search snippet is added.'), 4000)
        return
      }
      setQuote(
        sourceExcerpt({
          title: page.title || hit.title,
          url: hit.link,
          content: withoutMenus(page.content),
          truncated: !!page.truncated,
        })
      )
      toastActions.add(t('Text added to the message'), 1500)
    } catch (e) {
      toastActions.add(e instanceof Error ? e.message : String(e), 4000)
    } finally {
      setReading(null)
    }
  }

  return (
    <div
      className="flex h-full w-[380px] max-w-[45%] min-w-[300px] flex-none flex-col border-0 border-l border-solid border-chatbox-border-primary"
      data-testid="selection-search-panel"
    >
      <Flex align="center" gap={4} px="sm" h={40} className="flex-none">
        <Text size="sm" fw={500} className="min-w-0 flex-1">
          {t('Search')}
        </Text>
        <Tooltip label={t('Open this search in the browser')} withArrow openDelay={400}>
          <ActionIcon
            variant="subtle"
            color="chatbox-tertiary"
            size="md"
            aria-label={t('Open this search in the browser') ?? ''}
            onClick={() => void platform.openLink(browserSearchUrl(query.trim() || request.query))}
          >
            <ScalableIcon icon={IconWorld} size={16} />
          </ActionIcon>
        </Tooltip>
        <ActionIcon
          variant="subtle"
          color="chatbox-tertiary"
          size="md"
          aria-label={t('Close') ?? ''}
          data-testid="selection-search-close"
          onClick={close}
        >
          <ScalableIcon icon={IconX} size={16} />
        </ActionIcon>
      </Flex>
      <form
        className="flex-none px-3 pb-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run(query)
        }}
      >
        <TextInput
          size="xs"
          value={query}
          aria-label={t('Search') ?? 'Search'}
          rightSection={
            busy ? (
              <Loader size={12} />
            ) : (
              <ActionIcon
                type="submit"
                variant="subtle"
                size="sm"
                color="chatbox-tertiary"
                aria-label={t('Search') ?? ''}
              >
                <ScalableIcon icon={IconSearch} size={14} />
              </ActionIcon>
            )
          }
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      </form>
      <ScrollArea className="min-h-0 flex-1" type="auto">
        <div className="px-3 pb-4" data-testid="selection-search-results">
          {error && (
            <Text size="xs" c="red" mb="xs" data-testid="selection-search-error">
              {error}
            </Text>
          )}
          {hits?.length === 0 && !error && !busy && (
            <Text size="xs" c="chatbox-tertiary">
              {t('Nothing found. Try other words.')}
            </Text>
          )}
          {(hits ?? []).map((hit) => (
            <div
              key={hit.link}
              className="mb-3 rounded-md border border-solid border-chatbox-border-primary p-2"
              data-testid="selection-search-hit"
            >
              <Text size="sm" fw={500} lineClamp={2} title={hit.title}>
                {hit.title || domainOf(hit.link)}
              </Text>
              <Text size="xs" c="chatbox-tertiary" truncate title={hit.link}>
                {domainOf(hit.link)}
              </Text>
              {hit.snippet && (
                <Text size="xs" mt={4} lineClamp={3}>
                  {hit.snippet}
                </Text>
              )}
              <Flex gap={4} mt={6} wrap="wrap">
                <Button
                  size="compact-xs"
                  variant="light"
                  leftSection={<ScalableIcon icon={IconLink} size={13} />}
                  onClick={() => addLink(hit)}
                >
                  {t('Add link')}
                </Button>
                <Button
                  size="compact-xs"
                  variant="light"
                  loading={reading === hit.link}
                  leftSection={<ScalableIcon icon={IconFileText} size={13} />}
                  onClick={() => void addText(hit)}
                >
                  {t('Add text')}
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<ScalableIcon icon={IconExternalLink} size={13} />}
                  onClick={() => void platform.openLink(hit.link)}
                >
                  {t('Open')}
                </Button>
              </Flex>
            </div>
          ))}
          {hits && hits.length > 0 && (
            <Text size="xs" c="chatbox-tertiary">
              {t(
                'Add a link or the text of a page to your message. The model reads links itself only when web search is on in this chat.'
              )}
            </Text>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}

export default SelectionSearchPanel
