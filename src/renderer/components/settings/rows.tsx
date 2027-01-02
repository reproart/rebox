import { Button, Flex, Group, Slider, Stack, Switch, Text, Tooltip, UnstyledButton } from '@mantine/core'
import { IconChevronRight, IconInfoCircle } from '@tabler/icons-react'
import clsx from 'clsx'
import { type FC, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Chip } from '@/components/common/Chip'

/**
 * The rows a settings page is made of: a name on the left, a control on the right, at most one line of words under the
 * name. What needs more to say says it over the small "i".
 */

interface RowText {
  name: string
  /** one line under the name */
  hint?: string | null
  /** the whole explanation, over the "i" */
  more?: string | null
}

const More: FC<{ text: string; about: string }> = ({ text, about }) => (
  <Tooltip
    label={text}
    withArrow
    maw={360}
    multiline
    className="!whitespace-normal"
    zIndex={3000}
    events={{ hover: true, focus: true, touch: true }}
  >
    <UnstyledButton
      aria-label={`${about}: ${text}`}
      className="inline-flex align-[-3px] ml-1.5 cursor-help"
      // beside a label: a look at the words must not flip the switch
      onClick={(e) => e.preventDefault()}
    >
      <IconInfoCircle size={16} className="text-chatbox-tint-tertiary" />
    </UnstyledButton>
  </Tooltip>
)

const Row: FC<RowText & { labelFor?: string; children: ReactNode }> = ({ name, hint, more, labelFor, children }) => (
  <Flex align="center" justify="space-between" wrap="wrap" columnGap="lg" rowGap={4} mih={44} py={6}>
    <div className="flex-[1_1_220px] min-w-0">
      <Text size="sm" component={labelFor ? 'label' : 'span'} {...(labelFor ? { htmlFor: labelFor } : {})}>
        {name}
      </Text>
      {more && <More text={more} about={name} />}
      {hint && (
        <Text size="xs" c="chatbox-tertiary" className="break-words">
          {hint}
        </Text>
      )}
    </div>
    {children}
  </Flex>
)

export const SwitchRow: FC<
  RowText & { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; testId?: string }
> = ({ on, onChange, disabled, testId, ...text }) => {
  const id = useId()
  return (
    <Row {...text} labelFor={id}>
      <Switch
        id={id}
        checked={on}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
        data-testid={testId}
      />
    </Row>
  )
}

/** One of a few */
export function ChoiceRow<T extends string>({
  value,
  options,
  onChange,
  ...text
}: RowText & {
  value: T
  /** `font`: the label shows what is chosen */
  options: { value: T; label: string; font?: string }[]
  onChange: (value: T) => void
}) {
  return (
    <Row {...text}>
      <Flex wrap="wrap" gap={4} role="group" aria-label={text.name}>
        {options.map((o) => (
          <Chip key={o.value} label={o.label} font={o.font} on={o.value === value} onClick={() => onChange(o.value)} />
        ))}
      </Flex>
    </Row>
  )
}

/** Any of a few */
export const AnyOfRow: FC<RowText & { options: { label: string; on: boolean; onToggle: () => void }[] }> = ({
  options,
  ...text
}) => (
  <Row {...text}>
    <Flex wrap="wrap" gap={4} role="group" aria-label={text.name}>
      {options.map((o) => (
        <Chip key={o.label} label={o.label} on={o.on} onClick={o.onToggle} />
      ))}
    </Flex>
  </Row>
)

export const SliderRow: FC<
  RowText & {
    value: number
    min: number
    max: number
    step: number
    show: (value: number) => string
    onChange: (value: number) => void
    disabled?: boolean
    testId?: string
  }
> = ({ value, min, max, step, show, onChange, disabled, testId, ...text }) => (
  <Row {...text}>
    <Flex align="center" gap="md" className="flex-[1_1_240px] max-w-[340px]">
      <Slider
        className="flex-1"
        min={min}
        max={max}
        step={step}
        value={value}
        label={null}
        disabled={disabled}
        onChange={onChange}
        thumbLabel={text.name}
        data-testid={testId}
      />
      <Text size="xs" c="chatbox-tertiary" ta="right" miw={48}>
        {show(value)}
      </Text>
    </Flex>
  </Row>
)

/** A folder on the disk: where it is, and buttons to choose another one or none */
export const FolderRow: FC<
  RowText & {
    folder?: string
    none: string
    choose: string
    change: string
    stop: string
    onChoose: () => void
    onStop: () => void
  }
> = ({ folder, none, choose, change, stop, onChoose, onStop, ...text }) => (
  <Row {...text} hint={folder || none}>
    <Group gap={4}>
      {folder && (
        <Button size="xs" variant="subtle" color="chatbox-gray" onClick={onStop}>
          {stop}
        </Button>
      )}
      <Button size="xs" variant="light" onClick={onChoose}>
        {folder ? change : choose}
      </Button>
    </Group>
  </Row>
)

/** A picture (an avatar, a background) or a button of some other kind */
export const OtherRow: FC<RowText & { children: ReactNode }> = Row

export const Part: FC<{ name: string; children: ReactNode }> = ({ name, children }) => (
  <section aria-label={name}>
    <Text size="xs" fw={500} c="chatbox-tertiary" mb={2}>
      {name}
    </Text>
    {children}
  </section>
)

/** What is seldom changed: folded, with the names of what is inside beside its own */
export const Fold: FC<{
  name: string
  inside: string[]
  /** someone was sent to what is in it */
  startOpen?: boolean
  children: ReactNode
}> = ({ name, inside, startOpen = false, children }) => {
  const [open, setOpen] = useState(startOpen)
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (startOpen) section.current?.scrollIntoView?.({ block: 'center' })
  }, [startOpen])
  return (
    <section ref={section} aria-label={name} className="border-0 border-t border-solid border-chatbox-border-primary">
      <UnstyledButton
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="w-full min-h-12 flex items-center gap-2"
      >
        <IconChevronRight
          size={16}
          className={clsx('flex-none text-chatbox-tint-tertiary transition-transform', open && 'rotate-90')}
        />
        <Text size="sm" fw={500} className="flex-none max-w-full">
          {name}
        </Text>
        {!open && (
          <Text size="xs" c="chatbox-tertiary" truncate="end" className="min-w-0 flex-1">
            {inside.join(', ')}
          </Text>
        )}
      </UnstyledButton>
      {open && (
        <Stack gap={0} pl={24} pb="sm">
          {children}
        </Stack>
      )}
    </section>
  )
}
