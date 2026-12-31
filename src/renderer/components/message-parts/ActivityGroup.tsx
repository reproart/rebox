import type { Message, MessageToolCallPart } from '@shared/types'
import { type FC, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatElapsedTime } from '@/hooks/useThinkingTimer'
import { getToolName } from '@/packages/tools'
import { type ActivityGroup, lastStep, type StepItem, summarizeActivity } from './group-parts'
import { QuietRow } from './QuietRow'
import { ReasoningContentUI, ToolCallPartUI, WebSearchGroupUI } from './ToolCallPartUI'

/** A short hint of what a tool call is about: the query or the address */
function stepHint(part: MessageToolCallPart): string | undefined {
  const args = part.args as Record<string, unknown> | undefined
  const value = args?.query ?? args?.url ?? args?.path ?? args?.task ?? args?.question ?? args?.pattern ?? args?.code
  return typeof value === 'string' && value.trim() ? value.trim().split('\n')[0] : undefined
}

/**
 * A run of steps (reasoning, searches, pages read, tools) as one quiet line. While the reply is
 * being written it names the step in progress; when it is done it counts what was done. The group is closed
 * also when a step failed: its line turns red and counts the failures, which is seen without opening it.
 * The steps themselves are the same rows as outside a group.
 */
export const ActivityGroupUI: FC<{
  group: ActivityGroup
  message: Message
  /** the group is the last thing of the reply, which is still being written */
  live: boolean
  onCopyReasoningContent: (content: string) => (e: React.MouseEvent<HTMLButtonElement>) => void
  /** a last line among the opened steps */
  footer?: ReactNode
}> = ({ group, message, live, onCopyReasoningContent, footer }) => {
  const { t } = useTranslation()
  const summary = summarizeActivity(group.items)
  const running = live && (message.generating ?? false)
  const [expanded, setExpanded] = useState(false)

  const step = lastStep(group.items)
  const currentDetail =
    step?.type === 'tool-call'
      ? [getToolName(step.toolName), stepHint(step as MessageToolCallPart)].filter(Boolean).join(' · ')
      : t('Thinking')

  const counts = [
    summary.searches ? t('Searches: {{count}}', { count: summary.searches }) : undefined,
    summary.pages ? t('Pages: {{count}}', { count: summary.pages }) : undefined,
    summary.tools ? t('Other tools: {{count}}', { count: summary.tools }) : undefined,
    summary.thinkingMs > 0 ? t('Thinking: {{time}}', { time: formatElapsedTime(summary.thinkingMs) }) : undefined,
    summary.failed ? t('Failed: {{count}}', { count: summary.failed }) : undefined,
  ].filter(Boolean)

  return (
    <QuietRow
      label={running ? t('Working…') : t('Worked on the answer')}
      detail={running ? currentDetail : counts.join(' · ')}
      status={running ? 'running' : summary.failed > 0 ? 'error' : 'done'}
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      bare
    >
      <div className="mt-1 mb-2 ml-1 pl-3 border-0 border-l border-solid border-chatbox-border-primary">
        {group.items.map((item, index) => (
          <Step
            key={stepKey(item, index)}
            item={item}
            message={message}
            onCopyReasoningContent={onCopyReasoningContent}
          />
        ))}
        {footer}
      </div>
    </QuietRow>
  )
}

function stepKey(item: StepItem, index: number) {
  if ('parts' in item) return `search-${item.parts[0]?.toolCallId ?? index}`
  if (item.type === 'tool-call') return item.toolCallId
  return `step-${index}`
}

const Step: FC<{
  item: StepItem
  message: Message
  onCopyReasoningContent: (content: string) => (e: React.MouseEvent<HTMLButtonElement>) => void
}> = ({ item, message, onCopyReasoningContent }) => {
  if ('parts' in item) return <WebSearchGroupUI parts={item.parts} />
  if (item.type === 'reasoning') {
    return <ReasoningContentUI message={message} part={item} onCopyReasoningContent={onCopyReasoningContent} />
  }
  if (item.type === 'tool-call') return <ToolCallPartUI part={item as MessageToolCallPart} />
  return null
}
