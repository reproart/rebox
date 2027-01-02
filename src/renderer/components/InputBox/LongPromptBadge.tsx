import { Text, Tooltip, UnstyledButton } from '@mantine/core'
import { priceStepAhead } from '@shared/spending'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { billingFor, listPrice } from '@/packages/spending/billing'

const thousands = (n: number) => `${Math.round(n / 1000)}K`
const usd = (n: number) => `$${Number.isInteger(Math.round(n * 1000) / 10) ? n.toFixed(2) : Number(n.toFixed(3))}`

/**
 * Some models cost more when a request is long: Claude Haiku 5.5 five times over 100K tokens. The dearer price is for
 * the whole request, the cached part too, and nothing in the chat shows it. So it is told when the next request comes
 * near to it, and when it is over; a click offers to compress the chat.
 */
export const LongPromptBadge: FC<{
  provider: string
  modelId: string
  /** the next request, as it is estimated */
  tokens: number
  onCompress?: () => void
}> = ({ provider, modelId, tokens, onCompress }) => {
  const { t } = useTranslation()
  const ahead = priceStepAhead(tokens, listPrice(provider, modelId))
  if (!ahead) return null
  const { state, times, from, to } = ahead
  const over = thousands(ahead.over)
  const what = t('A request over {{over}} tokens costs {{times}} times more, all of it: {{to}} instead of {{from}}.', {
    over,
    times,
    from: `${usd(from.input)} / ${usd(from.output)}`,
    to: `${usd(to.input)} / ${usd(to.output)}`,
  })
  const lines = [
    state === 'near'
      ? t('About {{left}} tokens are left.', { left: thousands(Math.max(ahead.over - tokens, 0)) })
      : undefined,
    what,
    billingFor(provider, modelId).kind === 'subscription'
      ? t('With your sign-in you do not pay by tokens; how it counts towards the limits of the plan is not known.')
      : undefined,
    onCompress ? t('Click to compress the chat.') : undefined,
  ].filter(Boolean)
  return (
    <Tooltip withArrow multiline w={280} position="top" label={lines.join(' ')}>
      <UnstyledButton
        onClick={onCompress}
        data-testid="long-prompt-badge"
        data-state={state}
        aria-label={lines.join(' ')}
        className={`flex-shrink-0 rounded px-1.5 py-[1px] ${onCompress ? 'cursor-pointer' : 'cursor-default'} ${
          state === 'over' ? 'bg-red-500/15 text-red-500 font-medium' : 'bg-orange-500/15 text-orange-500'
        }`}
      >
        <Text span size="xs" c="inherit" fw="inherit" className="whitespace-nowrap">
          {state === 'over' ? `>${over} · ×${times}` : t('near {{over}}', { over })}
        </Text>
      </UnstyledButton>
    </Tooltip>
  )
}
