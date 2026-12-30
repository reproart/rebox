import { Button, Flex, PasswordInput, Select, Stack, Switch, Text, Title, Tooltip } from '@mantine/core'
import { IconCheck, IconX } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { ofetch } from 'ofetch'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import {
  canReadPages,
  getDeepSeekSearchApiKey,
  isLocalPageReaderActive,
  PROVIDERS_WITH_PARSE_LINK,
} from '@/packages/web-search'
import type WebSearch from '@/packages/web-search/base'
import { BochaSearch } from '@/packages/web-search/bocha'
import { BraveSearch } from '@/packages/web-search/brave'
import { DeepSeekSearch } from '@/packages/web-search/deepseek'
import { isLocalReaderAvailable } from '@/packages/web-search/local-reader'
import { QUERIT_SEARCH_URL } from '@/packages/web-search/querit'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/web-search')({
  component: RouteComponent,
})

export function RouteComponent() {
  const { t } = useTranslation()
  const setSettings = useSettingsStore((state) => state.setSettings)
  const extension = useSettingsStore((state) => state.extension)

  const [checkingQuerit, setCheckingQuerit] = useState(false)
  const [queritAvailable, setQueritAvailable] = useState<boolean>()
  const checkQuerit = async () => {
    if (extension.webSearch.queritApiKey) {
      setCheckingQuerit(true)
      setQueritAvailable(undefined)
      try {
        await ofetch(QUERIT_SEARCH_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${extension.webSearch.queritApiKey}`,
          },
          body: { query: 'Chatbox' },
        })
        setQueritAvailable(true)
      } catch (e) {
        setQueritAvailable(false)
      } finally {
        setCheckingQuerit(false)
      }
    }
  }

  const [checkingBocha, setCheckingBocha] = useState(false)
  const [bochaAvailable, setBochaAvailable] = useState<boolean>()
  const checkBocha = async () => {
    if (extension.webSearch.bochaApiKey) {
      setCheckingBocha(true)
      setBochaAvailable(undefined)
      try {
        await new BochaSearch(extension.webSearch.bochaApiKey).search('Chatbox')
        setBochaAvailable(true)
      } catch (e) {
        setBochaAvailable(false)
      } finally {
        setCheckingBocha(false)
      }
    }
  }

  const [checkingTavily, setCheckingTavily] = useState(false)
  const [tavilyAvaliable, setTavilyAvaliable] = useState<boolean>()
  const checkTavily = async () => {
    if (extension.webSearch.tavilyApiKey) {
      setCheckingTavily(true)
      setTavilyAvaliable(undefined)
      try {
        await ofetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${extension.webSearch.tavilyApiKey}`,
          },
          body: {
            query: 'Chatbox',
            search_depth: 'basic',
            include_domains: [],
            exclude_domains: [],
          },
        })
        setTavilyAvaliable(true)
      } catch (e) {
        setTavilyAvaliable(false)
      } finally {
        setCheckingTavily(false)
      }
    }
  }

  return (
    <Stack p="md" gap="xxl">
      <Title order={5}>{t('Web Search')}</Title>

      <AdaptiveSelect
        comboboxProps={{ withinPortal: true, withArrow: true }}
        data={[
          { value: 'bing', label: t('Bing Search (Free)') },
          { value: 'tavily', label: 'Tavily' },
          { value: 'bocha', label: 'BoCha' },
          { value: 'querit', label: 'Querit' },
          { value: 'deepseek', label: 'DeepSeek' },
          { value: 'brave', label: 'Brave Search' },
        ]}
        value={extension.webSearch.provider}
        onChange={(e) =>
          e &&
          setSettings({
            extension: {
              ...extension,
              webSearch: {
                ...extension.webSearch,
                provider: e as typeof extension.webSearch.provider,
              },
            },
          })
        }
        label={t('Search Provider')}
        maw={320}
      />
      {isLocalReaderAvailable() && PROVIDERS_WITH_PARSE_LINK.has(extension.webSearch.provider) && (
        <AdaptiveSelect
          comboboxProps={{ withinPortal: true, withArrow: true }}
          data={[
            { value: 'local', label: t('In this app') },
            { value: 'provider', label: t('Through the search provider') },
          ]}
          value={extension.webSearch.pageReader ?? 'local'}
          onChange={(e) =>
            e &&
            setSettings({
              extension: {
                ...extension,
                webSearch: { ...extension.webSearch, pageReader: e as 'local' | 'provider' },
              },
            })
          }
          label={t('Read webpages')}
          description={t(
            'In this app: pages are downloaded straight from the site and no third party sees the address. Through the search provider: the address is sent to its API.'
          )}
          maw={320}
        />
      )}
      {isLocalPageReaderActive(extension.webSearch.provider) && (
        <Switch
          checked={extension.webSearch.renderJsPages !== false}
          onChange={(e) =>
            setSettings({
              extension: {
                ...extension,
                webSearch: { ...extension.webSearch, renderJsPages: e.currentTarget.checked },
              },
            })
          }
          label={t('Open pages that need JavaScript in a hidden browser window')}
          description={t(
            'Used only when a plain download fails or returns no text. The window has no access to your chats or logins, blocks local addresses and is closed right after reading.'
          )}
        />
      )}
      <Stack gap={4}>
        <Text size="xs" c="chatbox-gray">
          {t('Provided tools')}
        </Text>
        {(() => {
          const supportsParseLink = canReadPages(extension.webSearch.provider)
          const tools: { label: string; supported: boolean }[] = [
            { label: t('Web Search'), supported: true },
            { label: t('Read Webpage'), supported: supportsParseLink },
          ]
          return tools.map(({ label, supported }) => (
            <Flex key={label} align="center" gap="xs">
              {supported ? (
                <IconCheck size={14} color="var(--mantine-color-chatbox-success-6)" />
              ) : (
                <IconX size={14} color="var(--mantine-color-chatbox-gray-5)" />
              )}
              <Text size="xs" c={supported ? undefined : 'chatbox-gray'}>
                {label}
              </Text>
            </Flex>
          ))
        })()}
      </Stack>
      {extension.webSearch.provider === 'bing' && (
        <Text size="xs" c="chatbox-gray">
          {t(
            'Bing Search is provided for free use, but it may have limitations and is subject to change by Microsoft.'
          )}
        </Text>
      )}
      {/* Tavily API Key */}
      {extension.webSearch.provider === 'tavily' && (
        <Stack gap="xs">
          <Text fw="600">{t('Tavily API Key')}</Text>
          <Flex align="center" gap="xs">
            <PasswordInput
              flex={1}
              maw={320}
              value={extension.webSearch.tavilyApiKey}
              onChange={(e) => {
                setTavilyAvaliable(undefined)
                setSettings({
                  extension: {
                    ...extension,
                    webSearch: {
                      ...extension.webSearch,
                      tavilyApiKey: e.currentTarget.value,
                    },
                  },
                })
              }}
              error={tavilyAvaliable === false}
            />
            <Button
              color="blue"
              variant="light"
              onClick={checkTavily}
              loading={checkingTavily}
              disabled={!extension.webSearch.tavilyApiKey?.trim()}
            >
              {t('Check')}
            </Button>
          </Flex>

          {typeof tavilyAvaliable === 'boolean' ? (
            tavilyAvaliable ? (
              <Text size="xs" c="chatbox-success">
                {t('Connection successful!')}
              </Text>
            ) : (
              <Text size="xs" c="chatbox-error">
                {t('API key invalid!')}
              </Text>
            )
          ) : null}
          <Button
            variant="transparent"
            size="compact-xs"
            px={0}
            className="self-start"
            onClick={() => platform.openLink('https://app.tavily.com?utm_source=chatbox')}
          >
            {t('Get API Key')}
          </Button>
        </Stack>
      )}
      {/* BoCha API Key */}
      {extension.webSearch.provider === 'bocha' && (
        <Stack gap="xs">
          <Text fw="600">{t('BoCha API Key')}</Text>
          <Flex align="center" gap="xs">
            <PasswordInput
              flex={1}
              maw={320}
              value={extension.webSearch.bochaApiKey}
              onChange={(e) => {
                setBochaAvailable(undefined)
                setSettings({
                  extension: {
                    ...extension,
                    webSearch: {
                      ...extension.webSearch,
                      bochaApiKey: e.currentTarget.value,
                    },
                  },
                })
              }}
              error={bochaAvailable === false}
            />
            <Button
              color="blue"
              variant="light"
              onClick={checkBocha}
              loading={checkingBocha}
              disabled={!extension.webSearch.bochaApiKey?.trim()}
            >
              {t('Check')}
            </Button>
          </Flex>

          {typeof bochaAvailable === 'boolean' ? (
            bochaAvailable ? (
              <Text size="xs" c="chatbox-success">
                {t('Connection successful!')}
              </Text>
            ) : (
              <Text size="xs" c="chatbox-error">
                {t('API key invalid!')}
              </Text>
            )
          ) : null}
          <Button
            variant="transparent"
            size="compact-xs"
            px={0}
            className="self-start"
            onClick={() => platform.openLink('https://open.bochaai.com')}
          >
            {t('Get API Key')}
          </Button>
        </Stack>
      )}
      {/* Querit API Key */}
      {extension.webSearch.provider === 'querit' && (
        <Stack gap="xs">
          <Text fw="600">{t('Querit API Key')}</Text>
          <Flex align="center" gap="xs">
            <PasswordInput
              flex={1}
              maw={320}
              value={extension.webSearch.queritApiKey}
              onChange={(e) => {
                setQueritAvailable(undefined)
                setSettings({
                  extension: {
                    ...extension,
                    webSearch: {
                      ...extension.webSearch,
                      queritApiKey: e.currentTarget.value,
                    },
                  },
                })
              }}
              placeholder={t('Enter your Querit API Key') || 'Enter your Querit API Key'}
              error={queritAvailable === false}
            />
            <Button
              color="blue"
              variant="light"
              onClick={checkQuerit}
              loading={checkingQuerit}
              disabled={!extension.webSearch.queritApiKey?.trim()}
            >
              {t('Check')}
            </Button>
          </Flex>

          {typeof queritAvailable === 'boolean' ? (
            queritAvailable ? (
              <Text size="xs" c="chatbox-success">
                {t('Connection successful!')}
              </Text>
            ) : (
              <Text size="xs" c="chatbox-error">
                {t('API key invalid!')}
              </Text>
            )
          ) : null}

          <Button
            variant="transparent"
            size="compact-xs"
            px={0}
            className="self-start"
            onClick={() => platform.openLink('https://www.querit.ai')}
          >
            {t('Get API Key')}
          </Button>

          {/* Querit Configuration Options */}
          <Stack mt="md" gap="sm">
            <Title order={6}>{t('Querit Search Options')}</Title>

            {/* Max Results */}
            <Stack gap="xs">
              <Flex align="center" gap="xs">
                <Text size="sm">{t('Max Results')}</Text>
                <Tooltip label={t('Maximum number of results to return.')}>
                  <Text size="sm" c="gray">
                    ⓘ
                  </Text>
                </Tooltip>
              </Flex>
              <Select
                comboboxProps={{ withinPortal: true, withArrow: true }}
                data={[
                  { value: '1', label: '1' },
                  { value: '2', label: '2' },
                  { value: '3', label: '3' },
                  { value: '4', label: '4' },
                  { value: '5', label: '5' },
                  { value: '6', label: '6' },
                  { value: '7', label: '7' },
                  { value: '8', label: '8' },
                  { value: '9', label: '9' },
                  { value: '10', label: '10' },
                ]}
                value={String(extension.webSearch.queritMaxResults || 5)}
                onChange={(e) =>
                  e &&
                  setSettings({
                    extension: {
                      ...extension,
                      webSearch: {
                        ...extension.webSearch,
                        queritMaxResults: parseInt(e),
                      },
                    },
                  })
                }
                maw={320}
              />
            </Stack>

            {/* Time Range */}
            <Stack gap="xs">
              <Flex align="center" gap="xs">
                <Text size="sm">{t('Time Range')}</Text>
                <Tooltip label={t('Time range of the search. For example, the last month.')}>
                  <Text size="sm" c="gray">
                    ⓘ
                  </Text>
                </Tooltip>
              </Flex>
              <Select
                comboboxProps={{ withinPortal: true, withArrow: true }}
                data={[
                  { value: 'none', label: 'None' },
                  { value: 'd1', label: 'Day' },
                  { value: 'w1', label: 'Week' },
                  { value: 'm1', label: 'Month' },
                  { value: 'y1', label: 'Year' },
                ]}
                value={extension.webSearch.queritTimeRange || 'none'}
                onChange={(e) =>
                  e &&
                  setSettings({
                    extension: {
                      ...extension,
                      webSearch: {
                        ...extension.webSearch,
                        queritTimeRange: e,
                      },
                    },
                  })
                }
                maw={320}
              />
            </Stack>
          </Stack>
        </Stack>
      )}
      {extension.webSearch.provider === 'deepseek' && (
        <ApiKeySection
          title={t('DeepSeek API Key')}
          value={extension.webSearch.deepseekApiKey}
          placeholder={t('Leave empty to use the key from the DeepSeek model provider')}
          description={t('DeepSeek Search API is billed per request on your DeepSeek account.')}
          getKeyUrl="https://platform.deepseek.com/api_keys"
          onChange={(value) =>
            setSettings({ extension: { ...extension, webSearch: { ...extension.webSearch, deepseekApiKey: value } } })
          }
          createSearch={() => {
            const apiKey = getDeepSeekSearchApiKey()
            return apiKey ? new DeepSeekSearch(apiKey, 1) : null
          }}
        />
      )}
      {extension.webSearch.provider === 'brave' && (
        <ApiKeySection
          title={t('Brave Search API Key')}
          value={extension.webSearch.braveApiKey}
          getKeyUrl="https://api-dashboard.search.brave.com/app/keys"
          onChange={(value) =>
            setSettings({ extension: { ...extension, webSearch: { ...extension.webSearch, braveApiKey: value } } })
          }
          createSearch={() => {
            const apiKey = extension.webSearch.braveApiKey?.trim()
            return apiKey ? new BraveSearch(apiKey, 1) : null
          }}
        />
      )}
    </Stack>
  )
}

function ApiKeySection(props: {
  title: string
  value?: string
  placeholder?: string | null
  description?: string | null
  getKeyUrl: string
  onChange: (value: string) => void
  /** Returns a provider for the connection check, or null when no key is available. */
  createSearch: () => WebSearch | null
}) {
  const { t } = useTranslation()
  const [checking, setChecking] = useState(false)
  const [available, setAvailable] = useState<boolean>()
  const canCheck = !!props.createSearch()

  const check = async () => {
    const search = props.createSearch()
    if (!search) return
    setChecking(true)
    setAvailable(undefined)
    try {
      await search.search('Rebox')
      setAvailable(true)
    } catch {
      setAvailable(false)
    } finally {
      setChecking(false)
    }
  }

  return (
    <Stack gap="xs">
      <Text fw="600">{props.title}</Text>
      <Flex align="center" gap="xs">
        <PasswordInput
          flex={1}
          maw={320}
          value={props.value ?? ''}
          placeholder={props.placeholder ?? undefined}
          onChange={(e) => {
            setAvailable(undefined)
            props.onChange(e.currentTarget.value)
          }}
          error={available === false}
        />
        <Button color="blue" variant="light" onClick={check} loading={checking} disabled={!canCheck}>
          {t('Check')}
        </Button>
      </Flex>
      {typeof available === 'boolean' ? (
        available ? (
          <Text size="xs" c="chatbox-success">
            {t('Connection successful!')}
          </Text>
        ) : (
          <Text size="xs" c="chatbox-error">
            {t('API key invalid!')}
          </Text>
        )
      ) : null}
      {props.description && (
        <Text size="xs" c="chatbox-gray">
          {props.description}
        </Text>
      )}
      <Button
        variant="transparent"
        size="compact-xs"
        px={0}
        className="self-start"
        onClick={() => platform.openLink(props.getKeyUrl)}
      >
        {t('Get API Key')}
      </Button>
    </Stack>
  )
}
