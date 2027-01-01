import { Popover, Text, UnstyledButton } from '@mantine/core'
import { type AnswerCost, costTotal, formatUsd } from '@shared/spending'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SumRow } from './SumRow'

/** What stands under an answer: undefined when there is nothing to say (an own model, an unknown price) */
export function costLabel(
  cost: (AnswerCost & { guessed?: boolean }) | undefined,
  t: (key: string) => string | null
): string | undefined {
  if (!cost) return undefined
  const total = costTotal(cost)
  if (total <= 0) return cost.none === 'subscription' ? (t('by subscription') ?? undefined) : undefined
  const exact = cost.exact && !cost.helpers && !cost.cut
  return `${exact ? '' : '≈ '}${formatUsd(total)}${cost.peak ? `, ${t('peak')}` : ''}`
}

/** The cost of an answer in the line under it; pressed, it opens into what it is made of */
export const AnswerCostTip: FC<{ cost: AnswerCost & { guessed?: boolean }; label: string; first: boolean }> = ({
  cost,
  label,
  first,
}) => {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const n = (tokens: number) => tokens.toLocaleString(i18n.language)
  const text = (
    <Text
      size="11px"
      c={open ? 'chatbox-brand' : 'chatbox-tertiary'}
      ff="monospace"
      lh={1.4}
      className="whitespace-nowrap"
    >
      {first ? label : `· ${label}`}
    </Text>
  )
  if (costTotal(cost) <= 0) return text

  const { tokens } = cost
  const parts = cost.fresh !== undefined && tokens
  const saved = cost.uncached !== undefined ? cost.uncached - cost.usd : 0
  return (
    <Popover opened={open} onChange={setOpen} position="top-start" shadow="md" width={320} withinPortal>
      <Popover.Target>
        <UnstyledButton
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${t('Cost')}: ${label}`}
          data-testid="answer-cost"
        >
          {text}
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown p="sm" data-testid="answer-cost-details">
        {parts && (
          <>
            <SumRow
              name={t('New input')}
              hint={[
                t('{{n}} tokens', { n: n(tokens.input - tokens.cached) }),
                tokens.written > 0 ? t('written to the cache') : undefined,
              ]
                .filter(Boolean)
                .join(', ')}
              value={formatUsd(cost.fresh ?? 0)}
            />
            {tokens.cached > 0 && (
              <SumRow
                name={t('From the cache')}
                hint={t('{{n}} tokens', { n: n(tokens.cached) })}
                value={formatUsd(cost.cached ?? 0)}
              />
            )}
            <SumRow
              name={t('Answer')}
              hint={[
                t('{{n}} tokens', { n: n(tokens.output) }),
                tokens.reasoning > 0 ? t('with the thinking') : undefined,
              ]
                .filter(Boolean)
                .join(', ')}
              value={formatUsd(cost.output ?? 0)}
            />
          </>
        )}
        {!parts && cost.usd > 0 && (
          <SumRow
            name={t('Answer')}
            hint={tokens ? t('{{n}} tokens', { n: n(tokens.input + tokens.output) }) : undefined}
            value={formatUsd(cost.usd)}
          />
        )}
        {!!cost.helpers && (
          <SumRow
            name={t('Agent and expert')}
            hint={t('Calls: {{count}}', { count: cost.helperCalls ?? 1 })}
            value={formatUsd(cost.helpers)}
          />
        )}
        <SumRow name={t('This answer')} value={label} total />
        <Text size="xs" c="chatbox-tertiary" mt={8}>
          {[
            cost.exact ? t('The provider named the amount.') : undefined,
            saved > 0.00005 ? t('Without the cache: ≈ {{usd}}.', { usd: formatUsd(cost.usd + saved) }) : undefined,
            cost.price
              ? t('For a million tokens: input ${{input}}, output ${{output}}.', {
                  input: cost.price.input,
                  output: cost.price.output,
                })
              : undefined,
            cost.peak ? t('At the peak hours DeepSeek costs double.') : undefined,
            cost.cut ? t('It was stopped: what the provider took for the last request is not known.') : undefined,
            cost.guessed ? t("Worked out from the saved tokens by today's prices, without the agent.") : undefined,
          ]
            .filter(Boolean)
            .join(' ')}
        </Text>
      </Popover.Dropdown>
    </Popover>
  )
}
