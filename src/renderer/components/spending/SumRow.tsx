import { Flex, Text } from '@mantine/core'
import type { FC } from 'react'

/** "Name … $0.05", the same in the card of an answer and in the menu of a chat */
export const SumRow: FC<{
  name: string | null
  hint?: string | null
  value: string
  total?: boolean
  quiet?: boolean
}> = ({ name, hint, value, total, quiet }) => (
  <Flex
    align="baseline"
    gap="md"
    py={3}
    className={total ? 'mt-1 border-0 border-t border-solid border-chatbox-border-primary pt-2' : undefined}
  >
    <div className="min-w-0 flex-1">
      <Text size="sm" fw={total ? 600 : undefined} c={quiet ? 'chatbox-secondary' : undefined}>
        {name}
      </Text>
      {hint && (
        <Text size="xs" c="chatbox-tertiary">
          {hint}
        </Text>
      )}
    </div>
    <Text
      size="sm"
      fw={total ? 600 : undefined}
      c={quiet ? 'chatbox-secondary' : undefined}
      className="flex-none tabular-nums"
    >
      {value}
    </Text>
  </Flex>
)
