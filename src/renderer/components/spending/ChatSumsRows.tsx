import { Text } from '@mantine/core'
import { type ChatSums, formatUsd } from '@shared/spending'
import type { TFunction } from 'i18next'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { SumRow } from './SumRow'

/** "Not counted: pictures 2, answers without a price 3"; undefined when all was */
export function notCounted(s: { pictures: number; unknown: number; cut: number }, t: TFunction): string | undefined {
  const parts = [
    s.pictures > 0 ? t('pictures: {{count}}', { count: s.pictures }) : undefined,
    s.unknown > 0 ? t('without a known price: {{count}}', { count: s.unknown }) : undefined,
    s.cut > 0 ? t('stopped answers: {{count}}', { count: s.cut }) : undefined,
  ].filter(Boolean)
  return parts.length > 0 ? `${t('Not counted')}: ${parts.join(', ')}.` : undefined
}

/** What the chat cost, in the menu of its token counter */
export const ChatSumsRows: FC<{ usd: number; sums: ChatSums }> = ({ usd, sums }) => {
  const { t } = useTranslation()
  const answers = (sums.usd.answer ?? 0) + (sums.usd.task ?? 0)
  const left = notCounted(sums, t)
  return (
    <div data-testid="chat-cost">
      <SumRow name={t('The whole chat')} value={usd > 0 ? `≈ ${formatUsd(usd)}` : '–'} />
      {answers > 0 && (
        <SumRow quiet name={t('Answers: {{count}}', { count: sums.answers })} value={formatUsd(answers)} />
      )}
      {!!sums.usd.agent && <SumRow quiet name={t('Agent and expert')} value={formatUsd(sums.usd.agent)} />}
      {!!sums.usd.service && <SumRow quiet name={t('Names and compaction')} value={formatUsd(sums.usd.service)} />}
      {sums.before && (
        <SumRow
          quiet
          name={t('Earlier answers: {{count}}', { count: sums.before.answers })}
          hint={t('from the saved tokens, without the agent')}
          value={formatUsd(sums.before.usd)}
        />
      )}
      {left && (
        <Text size="xs" c="chatbox-tertiary" mt={4} className="whitespace-normal">
          {left}
        </Text>
      )}
    </div>
  )
}
