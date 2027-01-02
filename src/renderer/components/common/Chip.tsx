import { UnstyledButton } from '@mantine/core'
import clsx from 'clsx'

/** One of a few quiet choices in a row: a tag of the start screen, a kind of fragment */
export function Chip(props: {
  label: string
  on?: boolean
  count?: number
  strong?: boolean
  font?: string
  onClick: () => void
}) {
  return (
    <UnstyledButton
      // without `on` it is not a choice but a button ("All tags")
      aria-pressed={props.on}
      onClick={props.onClick}
      style={props.font ? { fontFamily: props.font } : undefined}
      className={clsx(
        'h-8 px-3 rounded-full text-sm transition-colors',
        props.on
          ? 'bg-chatbox-background-brand-secondary text-chatbox-tint-primary'
          : props.strong
            ? 'text-chatbox-tint-primary hover:bg-[var(--rebox-hover)]'
            : 'text-chatbox-tint-tertiary hover:bg-[var(--rebox-hover)]'
      )}
    >
      {props.label}
      {!!props.count && <span className="ml-1.5 text-xs text-chatbox-tint-brand">{props.count}</span>}
    </UnstyledButton>
  )
}
