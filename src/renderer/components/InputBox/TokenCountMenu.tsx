import { Flex, Loader, Menu, Switch, Text, Tooltip } from '@mantine/core'
import type { ChatSums } from '@shared/spending'
import { formatNumber } from '@shared/utils'
import { IconFileZip } from '@tabler/icons-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { ChatSumsRows } from '../spending/ChatSumsRows'
import { ScalableIcon } from '../common/ScalableIcon'

type Props = {
  currentInputTokens: number
  contextTokens: number
  /** the rules and the descriptions of the tools, in every request once (see shared/context/request-overhead.ts) */
  overheadTokens?: number
  totalTokens: number
  isCalculating?: boolean
  pendingTasks?: number
  totalContextMessages?: number
  /** Chapters in the chat, and how many messages of the previous one are in the context */
  chapterCount?: number
  carriedMessageCount?: number
  contextWindow?: number
  /** the provider's prompt cache over the last answers, and a fall of it (see shared/cache-stats.ts); unset: the provider says nothing */
  cache?: { percent: number; answers: number } | null
  cacheDrop?: { before: number; after: number } | null
  /** what the chat cost (see shared/spending.ts) */
  spent?: { usd: number; sums: ChatSums } | null
  currentMessageCount?: number
  maxContextMessageCount?: number
  children?: React.ReactNode
  onCompressClick?: () => void
  // Auto-compaction props
  autoCompactionEnabled?: boolean
  isCompacting?: boolean
  contextWindowKnown?: boolean
  onAutoCompactionChange?: (enabled: boolean) => void
}

const TokenCountMenu: FC<Props> = ({
  currentInputTokens,
  contextTokens,
  overheadTokens = 0,
  totalTokens,
  isCalculating = false,
  pendingTasks,
  totalContextMessages,
  chapterCount = 1,
  carriedMessageCount = 0,
  contextWindow,
  cache,
  cacheDrop,
  spent,
  currentMessageCount,
  maxContextMessageCount,
  children,
  onCompressClick,
  autoCompactionEnabled,
  isCompacting,
  contextWindowKnown = true,
  onAutoCompactionChange,
}) => {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()

  const autoCompactionToggle = onAutoCompactionChange !== undefined && (
    <Menu.Item closeMenuOnClick={false} style={{ cursor: 'default' }}>
      <Flex justify="space-between" align="center" gap="xs">
        <Flex align="center" gap="xs">
          <Text size="sm">{t('Auto Compaction')}</Text>
          <Text size="xs" c="dimmed">
            ({t('This session')})
          </Text>
        </Flex>
        {isCompacting ? (
          <Flex align="center" gap="xs">
            <Loader size="xs" />
            <Text size="xs" c="dimmed">
              {t('Compacting...')}
            </Text>
          </Flex>
        ) : (
          <Tooltip
            label={t('Context window unknown for this model')}
            disabled={contextWindowKnown}
            withArrow
            position="top"
          >
            <Switch
              size="xs"
              checked={autoCompactionEnabled}
              disabled={!contextWindowKnown || isCompacting}
              onChange={(e) => onAutoCompactionChange(e.currentTarget.checked)}
            />
          </Tooltip>
        )}
      </Flex>
    </Menu.Item>
  )

  return (
    <Menu
      trigger={isSmallScreen ? 'click' : 'hover'}
      openDelay={100}
      closeDelay={100}
      position="top"
      shadow="md"
      keepMounted
      transitionProps={{
        transition: 'pop',
        duration: 200,
      }}
    >
      <Menu.Target>{children}</Menu.Target>
      <Menu.Dropdown className="min-w-56">
        <Flex justify="space-between" align="center" px="xs" pt="xs" pb="4">
          <Text size="sm" fw={600}>
            {t('Estimated Token Usage')}
          </Text>
        </Flex>

        <Menu.Item disabled style={{ cursor: 'default' }}>
          <Flex justify="space-between" align="center" gap="xs">
            <Text size="sm">{t('Current input')}:</Text>
            <Text size="sm" fw={500}>
              {formatNumber(currentInputTokens)}
            </Text>
          </Flex>
        </Menu.Item>

        <Menu.Item disabled style={{ cursor: 'default' }}>
          <Flex justify="space-between" align="center" gap="xs">
            <Text size="sm">{t('Context')}:</Text>
            <Flex align="center" gap="xs">
              <Text size="sm" fw={500}>
                {isCalculating ? '~' : ''}
                {formatNumber(contextTokens)}
              </Text>
              {isCalculating &&
                pendingTasks !== undefined &&
                totalContextMessages !== undefined &&
                totalContextMessages > 0 && (
                  <Text size="xs" c="dimmed">
                    ({Math.max(0, totalContextMessages - pendingTasks)}/{totalContextMessages})
                  </Text>
                )}
            </Flex>
          </Flex>
        </Menu.Item>

        {overheadTokens > 0 && (
          <Menu.Item disabled style={{ cursor: 'default' }} data-testid="overhead-line">
            <Flex justify="space-between" align="center" gap="xs">
              <Text size="sm">{t('Rules and tools')}:</Text>
              <Text size="sm" fw={500}>
                {formatNumber(overheadTokens)}
              </Text>
            </Flex>
          </Menu.Item>
        )}

        {maxContextMessageCount !== undefined && currentMessageCount !== undefined && (
          <Menu.Item disabled style={{ cursor: 'default' }}>
            <Flex justify="space-between" align="center" gap="xs">
              <Text size="sm">{t('Context messages')}:</Text>
              <Text size="sm" fw={500}>
                {maxContextMessageCount === Number.MAX_SAFE_INTEGER
                  ? currentMessageCount
                  : `${currentMessageCount} / ${maxContextMessageCount}`}
              </Text>
            </Flex>
          </Menu.Item>
        )}

        {chapterCount > 1 && (
          <Menu.Item disabled style={{ cursor: 'default', whiteSpace: 'normal' }}>
            <Text size="xs" c="dimmed" maw={260}>
              {carriedMessageCount > 0
                ? t(
                    'The model sees only this chapter and the last exchanges of the previous one ({{count}} messages), not the whole chat.',
                    { count: carriedMessageCount }
                  )
                : t('The model sees only this chapter, not the whole chat.')}
            </Text>
          </Menu.Item>
        )}

        <Menu.Divider />

        <Menu.Item disabled style={{ cursor: 'default' }}>
          <Flex justify="space-between" align="center" gap="xs">
            <Text size="sm" fw={600}>
              {t('Total')}:
            </Text>
            <Text size="sm" fw={600}>
              {formatNumber(totalTokens)}
            </Text>
          </Flex>
        </Menu.Item>

        {contextWindow && (
          <Menu.Item disabled style={{ cursor: 'default' }}>
            <Flex justify="space-between" align="center" gap="xs">
              <Text size="sm">{t('Model limit')}:</Text>
              <Text size="sm" fw={500}>
                {formatNumber(contextWindow)}
              </Text>
            </Flex>
          </Menu.Item>
        )}

        {cache && (
          <Menu.Item disabled style={{ cursor: 'default', whiteSpace: 'normal' }} data-testid="cache-line">
            <Flex justify="space-between" align="center" gap="xs">
              <Text size="sm">{t('Prompt cache')}:</Text>
              <Tooltip
                label={t(
                  'The share of the input that the provider took from its cache, over the last {{count}} answers',
                  {
                    count: cache.answers,
                  }
                )}
                withArrow
                multiline
                w={240}
                position="left"
              >
                <Text size="sm" fw={500} c={cacheDrop ? 'orange' : undefined}>
                  {cache.percent}%
                </Text>
              </Tooltip>
            </Flex>
            {cacheDrop && (
              <Text size="xs" c="orange" mt={2} maw={260} data-testid="cache-drop">
                {t(
                  'The last answer hit the cache only {{after}}% (before: {{before}}%). Likely a change of the model, the tools or the settings, which makes the provider read the whole request again.',
                  { before: cacheDrop.before, after: cacheDrop.after }
                )}
              </Text>
            )}
          </Menu.Item>
        )}

        {spent && (
          <>
            <Menu.Divider />
            <div className="px-3 py-1">
              <ChatSumsRows {...spent} />
            </div>
          </>
        )}

        {autoCompactionToggle && (
          <>
            <Menu.Divider />
            {autoCompactionToggle}
          </>
        )}

        {onCompressClick && contextTokens > 0 && (
          <>
            <Menu.Divider />
            <Menu.Item
              leftSection={<ScalableIcon icon={IconFileZip} size={16} />}
              onClick={onCompressClick}
              color="chatbox-brand"
            >
              {t('Compress Conversation')}
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  )
}

export default TokenCountMenu
