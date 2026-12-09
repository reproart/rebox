import { ActionIcon, Box, Code, Group, Paper, Stack, Text } from '@mantine/core'
import type { FilesUndoInfo } from '@shared/mcp-files'
import { SECOND_PASS_TOOL } from '@shared/second-pass'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { Message, MessageReasoningPart, MessageToolCallPart } from '@shared/types'
import { IconBulb, IconCopy } from '@tabler/icons-react'
import { type FC, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ScalableIcon } from '@/components/common/ScalableIcon'
import { formatElapsedTime, useThinkingTimer } from '@/hooks/useThinkingTimer'
import { getToolName } from '@/packages/tools'
import type { SearchResultItem } from '@/packages/web-search'
import { AgentTaskUI, ExpertUI, SecondPassUI } from './AgentToolCallUI'
import { QuietRow } from './QuietRow'
import { RevertFileChange } from './RevertFileChange'

// ─── Tool Error Result ──────────────────────────────────────────────

function extractToolError(part: MessageToolCallPart): { errorCode?: number; errorText?: string } {
  if (part.state !== 'error') return {}
  const result = part.result as { error?: unknown; errorCode?: unknown } | undefined
  const errorCode = typeof result?.errorCode === 'number' ? result.errorCode : undefined
  const errorText = typeof result?.error === 'string' ? result.error : undefined
  return { errorCode, errorText }
}

const ToolCallErrorDetails: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const { errorText } = extractToolError(part)
  return (
    <Text size="sm" c="chatbox-error">
      {errorText || t('Tool call failed')}
    </Text>
  )
}

/**
 * Tracks an `expanded` boolean that auto-expands when `isError` flips to true,
 * while still letting the user manually toggle. Initial value matches `isError`
 * to avoid a one-frame collapse-then-expand flash on parts that mount as errors.
 */
function useAutoExpandOnError(isError: boolean): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [expanded, setExpanded] = useState(isError)
  useEffect(() => {
    if (isError) setExpanded(true)
  }, [isError])
  return [expanded, setExpanded]
}

// ─── Web Search ─────────────────────────────────────────────────────

function extractSearchResults(part: MessageToolCallPart): SearchResultItem[] {
  const result = part.result as Record<string, unknown> | undefined
  if (!result || typeof result !== 'object') return []
  const items = result.searchResults
  if (!Array.isArray(items)) return []
  return items.filter(
    (item): item is SearchResultItem =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.title === 'string' &&
      typeof item.link === 'string' &&
      typeof item.snippet === 'string'
  )
}

const getSafeExternalHref = (raw: string): string | null => {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (!/^https?:\/\//i.test(trimmed)) {
    return null
  }

  try {
    return new URL(trimmed).toString()
  } catch (_error) {
    const encoded = trimmed.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
    try {
      return new URL(encoded).toString()
    } catch (_innerError) {
      return null
    }
  }
}

const SearchResultCard: FC<{ index: number; result: SearchResultItem }> = ({ index, result }) => {
  const href = getSafeExternalHref(result.link)

  const content = (
    <Paper
      radius="md"
      p={8}
      bg="var(--chatbox-background-gray-secondary)"
      w={164}
      className="shrink-0 cursor-pointer hover:opacity-80 transition-opacity"
      title={result.title}
    >
      <Group gap={4} wrap="nowrap" align="flex-start">
        <Text size="xs" fw={600} className="shrink-0" m={0} lh={1.35}>
          {index + 1}.
        </Text>
        <Text size="xs" truncate="end" m={0} lh={1.35}>
          {result.title}
        </Text>
      </Group>
      <Text size="10px" truncate="end" c="chatbox-tertiary" m={0} mt={4} lh={1.25}>
        {result.link}
      </Text>
    </Paper>
  )

  if (!href) {
    return content
  }

  return (
    <Box component="a" href={href} target="_blank" rel="noopener noreferrer" className="no-underline">
      {content}
    </Box>
  )
}

function extractSearchQueries(parts: MessageToolCallPart[]): string[] {
  const queries: string[] = []
  for (const part of parts) {
    const args = part.args as Record<string, unknown> | undefined
    const query = args?.query
    if (typeof query === 'string' && query.trim()) {
      queries.push(query.trim())
    }
  }
  return queries
}

export const WebSearchGroupUI: FC<{ parts: MessageToolCallPart[] }> = ({ parts }) => {
  const { t } = useTranslation()
  const allResults = parts.flatMap((part) => extractSearchResults(part))
  const queries = extractSearchQueries(parts)
  const hasLoading = parts.some((p) => p.state === 'call')
  const hasError = parts.some((p) => p.state === 'error') && !hasLoading
  const allDone = parts.every((p) => p.state === 'result' || p.state === 'error')
  const resultCount = allResults.length
  const noResults = allDone && !hasError && resultCount === 0
  const summary =
    resultCount > 0 ? t('{{count}} results', { count: resultCount }) : noResults ? t('Search unsuccessful') : undefined

  const [expanded, setExpanded] = useAutoExpandOnError(hasError)
  const errorPart = hasError ? parts.find((p) => p.state === 'error') : undefined
  const hasDetails = allResults.length > 0 || queries.length > 0 || !!errorPart

  return (
    <QuietRow
      label={getToolName('web_search')}
      detail={summary ?? (hasLoading && queries.length ? queries[queries.length - 1] : undefined)}
      status={hasLoading ? 'running' : hasError || noResults ? 'error' : 'done'}
      expanded={expanded}
      onToggle={() => setExpanded((prev) => !prev)}
    >
      {hasDetails && (
        <Stack gap={6}>
          {queries.length > 0 && (
            <Group gap={4}>
              {queries.map((query, index) => (
                <Text key={`${index}-${query}`} size="xs" c="chatbox-tertiary" fs="italic" lh={1.4}>
                  "{query}"{index < queries.length - 1 && ','}
                </Text>
              ))}
            </Group>
          )}
          {allResults.length > 0 && (
            <div className="flex gap-2 overflow-x-auto" style={{ scrollbarWidth: 'thin' }}>
              {allResults.map((result, index) => (
                <SearchResultCard key={`${index}-${result.link}`} index={index} result={result} />
              ))}
            </div>
          )}
          {errorPart && <ToolCallErrorDetails part={errorPart} />}
        </Stack>
      )}
    </QuietRow>
  )
}

// ─── Parse Link ─────────────────────────────────────────────────────

const ParseLinkUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const isLoading = part.state === 'call'
  const isError = part.state === 'error'
  const [expanded, setExpanded] = useAutoExpandOnError(isError)
  const result = part.result as Record<string, unknown> | undefined
  const title = (result?.title as string) || ''
  const content = (result?.content as string) || ''
  const url = (result?.url as string) || ((part.args as Record<string, unknown>)?.url as string) || ''

  return (
    <QuietRow
      label={getToolName(part.toolName)}
      detail={isLoading || isError ? url : title || url}
      status={isLoading ? 'running' : isError ? 'error' : 'done'}
      expanded={expanded}
      onToggle={() => setExpanded((prev) => !prev)}
    >
      {(isError || content) && (
        <Stack gap={4}>
          {url && (
            <Text size="xs" c="chatbox-tertiary" style={{ wordBreak: 'break-all' }}>
              {url}
            </Text>
          )}
          {isError ? (
            <ToolCallErrorDetails part={part} />
          ) : (
            <Text size="sm" c="chatbox-tertiary" style={{ whiteSpace: 'pre-line', lineHeight: 1.5 }}>
              {content}
            </Text>
          )}
        </Stack>
      )}
    </QuietRow>
  )
}

// ─── General Tool Call ──────────────────────────────────────────────

const GeneralToolCallUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const isError = part.state === 'error'
  const [expanded, setExpanded] = useAutoExpandOnError(isError)
  const undo = (part.result as Record<string, { undo?: FilesUndoInfo | FilesUndoInfo[] } | undefined> | undefined)?.[
    TOOL_RESULT_UI_KEY
  ]?.undo

  return (
    <QuietRow
      label={getToolName(part.toolName)}
      status={part.state === 'call' ? 'running' : isError ? 'error' : 'done'}
      expanded={expanded}
      onToggle={() => setExpanded((prev) => !prev)}
    >
      <Stack gap="xs">
        <Box>
          <Text size="xs" c="chatbox-tertiary" fw={500} mb={2}>
            {t('Arguments')}
          </Text>
          <Code block>{JSON.stringify(part.args, null, 2)}</Code>
        </Box>
        {isError ? (
          <Box>
            <Text size="xs" c="chatbox-tertiary" fw={500} mb={2}>
              {t('Error')}
            </Text>
            <ToolCallErrorDetails part={part} />
          </Box>
        ) : (
          !!part.result && (
            <Box>
              <Text size="xs" c="chatbox-tertiary" fw={500} mb={2}>
                {t('Result')}
              </Text>
              <Code block>{JSON.stringify(stripToolResultUi(part.result), null, 2)}</Code>
            </Box>
          )
        )}
        {undo && expanded && <RevertFileChange undo={undo} />}
      </Stack>
    </QuietRow>
  )
}

// ─── Entry Point ────────────────────────────────────────────────────

export const ToolCallPartUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  if (part.toolName === 'web_search') {
    return <WebSearchGroupUI parts={[part]} />
  }
  if (part.toolName === 'parse_link') {
    return <ParseLinkUI part={part} />
  }
  if (part.toolName === 'delegate_task') {
    return <AgentTaskUI part={part} />
  }
  if (part.toolName === 'ask_expert') {
    return <ExpertUI part={part} />
  }
  if (part.toolName === SECOND_PASS_TOOL) {
    return <SecondPassUI part={part} />
  }
  return <GeneralToolCallUI part={part} />
}

// ─── Reasoning / Thinking (Minimal Inline) ──────────────────────────

export const ReasoningContentUI: FC<{
  message: Message
  part?: MessageReasoningPart
  onCopyReasoningContent: (content: string) => (e: React.MouseEvent<HTMLButtonElement>) => void
}> = ({ message, part, onCopyReasoningContent }) => {
  const reasoningContent = part?.text ?? message.reasoningContent ?? ''
  const { t } = useTranslation()
  const rawIsThinking =
    (message.generating &&
      part &&
      message.contentParts &&
      message.contentParts.length > 0 &&
      message.contentParts[message.contentParts.length - 1] === part) ||
    false

  // Once thinking transitions to done, lock it as done to prevent flicker
  // when new content parts are appended during streaming.
  const wasEverDoneRef = useRef(false)
  if (!rawIsThinking && (reasoningContent.length > 0 || (part?.duration && part.duration > 0))) {
    wasEverDoneRef.current = true
  }
  const isThinking = rawIsThinking && !wasEverDoneRef.current

  const [isExpanded, setIsExpanded] = useState<boolean>(false)

  const elapsedTime = useThinkingTimer(part?.startTime, isThinking)
  const shouldShowTimer = message.isStreamingMode === true

  const displayTime =
    part?.duration && part.duration > 0 ? part.duration : isThinking && elapsedTime > 0 ? elapsedTime : 0

  const toggleExpanded = useCallback(() => {
    setIsExpanded((prev) => !prev)
  }, [])

  const showCopy = isExpanded && reasoningContent.length > 0
  const copyButton = showCopy ? (
    <ActionIcon
      variant="subtle"
      size="xs"
      c="chatbox-gray"
      onClick={(e) => {
        e.stopPropagation()
        onCopyReasoningContent(reasoningContent)(e)
      }}
      aria-label={t('Copy reasoning content')}
    >
      <ScalableIcon icon={IconCopy} size={12} />
    </ActionIcon>
  ) : null

  const label = isThinking
    ? `${t('Thinking')}${shouldShowTimer && displayTime > 0 ? ` · ${formatElapsedTime(displayTime)}` : '…'}`
    : shouldShowTimer && displayTime > 0
      ? t('Thought for {{time}}', { time: formatElapsedTime(displayTime) })
      : t('Deeply thought')

  return (
    <QuietRow
      icon={<IconBulb size={14} strokeWidth={1.6} />}
      label={label}
      status={isThinking ? 'running' : 'done'}
      expanded={isExpanded}
      onToggle={toggleExpanded}
      actions={copyButton}
    >
      {reasoningContent.length > 0 && (
        <Text size="sm" c="chatbox-tertiary" style={{ whiteSpace: 'pre-line', lineHeight: 1.5 }}>
          {reasoningContent}
        </Text>
      )}
    </QuietRow>
  )
}
