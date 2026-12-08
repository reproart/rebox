import { Collapse, Group, Text, UnstyledButton } from '@mantine/core'
import { IconChevronDown, IconLoader } from '@tabler/icons-react'
import clsx from 'clsx'
import type { FC, ReactNode } from 'react'

/**
 * Rebox: how the work of a reply (reasoning, tool calls, searches, agents) is shown. One line of small
 * grey text with a chevron, in the manner of the "earlier messages summarized" block; the details
 * open in the same light card. No icons and no filled boxes, so that a reply with many steps does not
 * look louder than its text. A running step shows a tiny spinner, a failed one turns red.
 */

export type QuietStatus = 'running' | 'done' | 'error'

/** The card the details of a row open in (same look as the summary block) */
export const QUIET_CARD =
  'mt-1 mb-2 p-3 rounded-md bg-chatbox-background-secondary border border-solid border-chatbox-border-primary max-h-[440px] overflow-y-auto'

export const QuietRow: FC<{
  label: string
  detail?: string
  status?: QuietStatus
  expanded: boolean
  onToggle?: () => void
  /** a small mark before the label (only the thinking row has one: an anchor for the eye) */
  icon?: ReactNode
  /** extra controls on the line, e.g. a copy button */
  actions?: ReactNode
  /** the details; the row is not clickable without them */
  children?: ReactNode
  /** the card is not wrapped: for content that brings its own container */
  bare?: boolean
}> = ({ label, detail, status = 'done', expanded, onToggle, icon, actions, children, bare }) => {
  const error = status === 'error'
  const expandable = !!children && !!onToggle
  return (
    <div className="my-0.5">
      <Group gap={6} wrap="nowrap" maw="100%">
        <UnstyledButton
          onClick={expandable ? onToggle : undefined}
          style={{ cursor: expandable ? 'pointer' : 'default', minWidth: 0 }}
          aria-expanded={expandable ? expanded : undefined}
        >
          <Group gap={6} wrap="nowrap" className="select-none" style={{ minWidth: 0 }}>
            {icon && (
              <Text component="span" c="chatbox-tertiary" lh={1} className="flex-none">
                {icon}
              </Text>
            )}
            <Text
              size="xs"
              fw={500}
              m={0}
              lh="22px"
              c={error ? 'chatbox-error' : 'chatbox-tertiary'}
              className="whitespace-nowrap flex-none"
            >
              {label}
            </Text>
            {detail && (
              <Text
                size="xs"
                m={0}
                lh="22px"
                c={error ? 'chatbox-error' : 'chatbox-tertiary'}
                truncate="end"
                className="opacity-75"
                style={{ minWidth: 0 }}
              >
                · {detail}
              </Text>
            )}
            {status === 'running' && (
              <IconLoader size={11} className="animate-spin flex-none" color="var(--chatbox-tint-brand)" />
            )}
            {expandable && (
              <Text component="span" c="chatbox-tertiary" lh={1} className="flex-none">
                <IconChevronDown size={12} className={clsx('transition-transform', expanded ? 'rotate-180' : '')} />
              </Text>
            )}
          </Group>
        </UnstyledButton>
        {actions}
      </Group>
      {children && <Collapse in={expanded}>{bare ? children : <div className={QUIET_CARD}>{children}</div>}</Collapse>}
    </div>
  )
}
