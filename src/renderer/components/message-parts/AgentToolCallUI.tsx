import { Box, Code, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { MessageToolCallPart } from '@shared/types'
import {
  IconCheck,
  IconChecks,
  IconChevronDown,
  IconCircleXFilled,
  IconLoader,
  type IconProps,
  IconRobot,
  IconSchool,
} from '@tabler/icons-react'
import clsx from 'clsx'
import { type FC, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown from '@/components/Markdown'
import type { AgentRunUi } from '@/packages/model-calls/toolsets/agent'

type Status = 'running' | 'done' | 'error'

const Pill: FC<{
  icon: FC<IconProps>
  title: string
  status: Status
  summary?: string
  expanded: boolean
  onClick: () => void
}> = ({ icon: Icon, title, status, summary, expanded, onClick }) => {
  const color =
    status === 'running'
      ? 'var(--chatbox-tint-brand)'
      : status === 'error'
        ? 'var(--chatbox-tint-error)'
        : 'var(--chatbox-tint-success)'
  return (
    <UnstyledButton onClick={onClick} maw="100%">
      <Group
        gap={6}
        px={10}
        py={2}
        wrap="nowrap"
        maw="100%"
        style={{
          borderRadius: 'var(--mantine-radius-xl)',
          backgroundColor:
            status === 'error'
              ? 'color-mix(in srgb, var(--chatbox-tint-error) 8%, transparent)'
              : 'var(--chatbox-background-gray-secondary)',
          display: 'inline-flex',
        }}
      >
        <Icon size={13} color={color} style={{ flexShrink: 0 }} />
        <Text size="xs" fw={500} lh={1} c={status === 'error' ? 'chatbox-error' : undefined} style={{ flexShrink: 0 }}>
          {title}
        </Text>
        {status === 'running' ? (
          <IconLoader size={11} className="animate-spin" color={color} style={{ flexShrink: 0 }} />
        ) : status === 'error' ? (
          <IconCircleXFilled size={11} color={color} style={{ flexShrink: 0 }} />
        ) : (
          <IconCheck size={11} color={color} style={{ flexShrink: 0 }} />
        )}
        {summary && (
          <Text size="xs" c="chatbox-tertiary" lh={1} truncate="end">
            · {summary}
          </Text>
        )}
        <IconChevronDown
          size={11}
          color="var(--chatbox-tertiary)"
          style={{ flexShrink: 0 }}
          className={clsx('transition-transform', expanded ? 'rotate-180' : '')}
        />
      </Group>
    </UnstyledButton>
  )
}

const Section: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <Box>
    <Text size="xs" c="chatbox-tertiary" fw={500} mb={2}>
      {label}
    </Text>
    {children}
  </Box>
)

const Body: FC<{ status: Status; children: ReactNode }> = ({ status, children }) => (
  <Box
    ml={4}
    pl="sm"
    style={{
      borderLeft: `2px solid ${status === 'error' ? 'var(--chatbox-tint-error)' : status === 'running' ? 'var(--chatbox-tint-brand)' : 'var(--chatbox-tint-success)'}`,
    }}
  >
    <Stack gap="xs">{children}</Stack>
  </Box>
)

const Answer: FC<{ id: string; text: string }> = ({ id, text }) => (
  <Box className="text-sm" style={{ maxHeight: 480, overflowY: 'auto' }}>
    <Markdown uniqueId={id} enableMermaidRendering={false}>
      {text}
    </Markdown>
  </Box>
)

/** "mcp__files__read_file" → "read_file" */
const toolLabel = (name: string) => name.replace(/^mcp__.+?__/, '')

function partStatus(part: MessageToolCallPart, failed: boolean): Status {
  if (part.state === 'call') return 'running'
  return part.state === 'error' || failed ? 'error' : 'done'
}

function errorText(part: MessageToolCallPart): string | undefined {
  const result = part.result as { error?: unknown } | undefined
  return result?.error ? String(result.error) : undefined
}

/** delegate_task: the agent's live step log, then its report */
export const AgentTaskUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const args = (part.args ?? {}) as { task?: string; context?: string }
  const ui = (part.result as Record<string, unknown> | undefined)?.[TOOL_RESULT_UI_KEY] as AgentRunUi | undefined
  const error = errorText(part)
  const status = partStatus(part, !!error || ui?.status === 'error')
  const steps = ui?.steps ?? []
  const current = status === 'running' ? steps.at(-1) : undefined
  const summary = [
    ui?.model,
    steps.length ? t('{{count}} steps', { count: steps.length }) : undefined,
    current ? `${toolLabel(current.tool)} ${current.detail}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Stack gap={6} mb="xs">
      <Pill
        icon={IconRobot}
        title={t('Agent')}
        status={status}
        summary={summary}
        expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      />
      <Collapse in={expanded}>
        <Body status={status}>
          <Section label={t('Task')}>
            <Text size="sm" c="chatbox-secondary" className="whitespace-pre-wrap">
              {args.task}
              {args.context ? `\n\n${args.context}` : ''}
            </Text>
          </Section>
          {steps.length > 0 && (
            <Section label={t('Steps')}>
              <Stack gap={2}>
                {steps.map((step, i) => (
                  <Group key={`${i}-${step.tool}`} gap={6} wrap="nowrap">
                    {step.state === 'running' ? (
                      <IconLoader size={11} className="animate-spin" color="var(--chatbox-tint-brand)" />
                    ) : step.state === 'error' ? (
                      <IconCircleXFilled size={11} color="var(--chatbox-tint-error)" />
                    ) : (
                      <IconCheck size={11} color="var(--chatbox-tint-success)" />
                    )}
                    <Text size="xs" ff="monospace" style={{ flexShrink: 0 }}>
                      {toolLabel(step.tool)}
                    </Text>
                    <Text size="xs" c="chatbox-tertiary" truncate="end">
                      {step.detail}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Section>
          )}
          {status === 'error' ? (
            <Text size="sm" c="chatbox-error">
              {error ?? ui?.text ?? t('Tool call failed')}
            </Text>
          ) : (
            status === 'done' &&
            ui?.text && (
              <Section label={t('Report')}>
                <Answer id={`agent-${part.toolCallId}`} text={ui.text} />
              </Section>
            )
          )}
        </Body>
      </Collapse>
    </Stack>
  )
}

/** ask_expert: the question, what was sent with it, and the expert's answer */
export const ExpertUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const args = (part.args ?? {}) as { question?: string; context?: string }
  const result = part.result as { expert?: string; answer?: string } | undefined
  const error = errorText(part)
  const status = partStatus(part, !!error)

  return (
    <Stack gap={6} mb="xs">
      <Pill
        icon={IconSchool}
        title={t('Expert')}
        status={status}
        summary={result?.expert}
        expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      />
      <Collapse in={expanded}>
        <Body status={status}>
          <Section label={t('Question')}>
            <Text size="sm" c="chatbox-secondary" className="whitespace-pre-wrap">
              {args.question}
            </Text>
          </Section>
          {args.context && (
            <Section label={t('Sent with the question')}>
              <Code block style={{ maxHeight: 240, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
                {args.context}
              </Code>
            </Section>
          )}
          {status === 'error' ? (
            <Text size="sm" c="chatbox-error">
              {error ?? t('Tool call failed')}
            </Text>
          ) : (
            result?.answer && (
              <Section label={t('Answer')}>
                <Answer id={`expert-${part.toolCallId}`} text={result.answer} />
              </Section>
            )
          )}
        </Body>
      </Collapse>
    </Stack>
  )
}

/**
 * The second pass (see shared/second-pass.ts): the card holds the draft that was checked, what the
 * fresh reviewer did, and its report. The answer below the card is the final one.
 */
export const SecondPassUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const ui = (part.result as Record<string, unknown> | undefined)?.[TOOL_RESULT_UI_KEY] as AgentRunUi | undefined
  const error = errorText(part)
  const status = partStatus(part, !!error || ui?.status === 'error')
  const steps = ui?.steps ?? []
  const current = status === 'running' ? steps.at(-1) : undefined
  const summary = [
    status === 'running' ? t('Checking the answer with a fresh pass…') : undefined,
    steps.length ? t('{{count}} steps', { count: steps.length }) : undefined,
    current ? `${toolLabel(current.tool)} ${current.detail}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Stack gap={6} mb="xs">
      <Pill
        icon={IconChecks}
        title={t('Second pass')}
        status={status}
        summary={summary}
        expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      />
      <Collapse in={expanded}>
        <Body status={status}>
          {ui?.draft && (
            <Section label={t('Draft that was checked')}>
              <Answer id={`second-pass-draft-${part.toolCallId}`} text={ui.draft} />
            </Section>
          )}
          {steps.length > 0 && (
            <Section label={t('Steps')}>
              <Stack gap={2}>
                {steps.map((step, i) => (
                  <Group key={`${i}-${step.tool}`} gap={6} wrap="nowrap">
                    {step.state === 'running' ? (
                      <IconLoader size={11} className="animate-spin" color="var(--chatbox-tint-brand)" />
                    ) : step.state === 'error' ? (
                      <IconCircleXFilled size={11} color="var(--chatbox-tint-error)" />
                    ) : (
                      <IconCheck size={11} color="var(--chatbox-tint-success)" />
                    )}
                    <Text size="xs" ff="monospace" style={{ flexShrink: 0 }}>
                      {toolLabel(step.tool)}
                    </Text>
                    <Text size="xs" c="chatbox-tertiary" truncate="end">
                      {step.detail}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Section>
          )}
          {status === 'error' ? (
            <Text size="sm" c="chatbox-error">
              {error ?? ui?.text ?? t('The check did not work; the answer above is the draft.')}
            </Text>
          ) : (
            status === 'done' &&
            ui?.text && (
              <Section label={t('Review report')}>
                <Answer id={`second-pass-report-${part.toolCallId}`} text={ui.text} />
              </Section>
            )
          )}
        </Body>
      </Collapse>
    </Stack>
  )
}
