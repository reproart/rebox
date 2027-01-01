import { ActionIcon, Flex, Stack, Text, Title } from '@mantine/core'
import { formatUsd, type MonthSums, monthOf, type Purpose, sumUsd } from '@shared/spending'
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notCounted } from '@/components/spending/ChatSumsRows'
import { loadSpending, useSpending } from '@/packages/spending/store'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/spending')({
  component: RouteComponent,
})

const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number)
  return monthOf(new Date(y, m - 1 + by, 1).getTime())
}

const Bar: FC<{ name: string; hint?: string; usd: number; of: number }> = ({ name, hint, usd, of }) => (
  <div className="py-2">
    <Flex align="baseline" gap="md">
      <Text size="sm" className="min-w-0 flex-1 break-words">
        {name}
        {hint && (
          <Text span size="xs" c="chatbox-tertiary">
            {` · ${hint}`}
          </Text>
        )}
      </Text>
      <Text size="sm" className="flex-none tabular-nums">
        {formatUsd(usd)}
      </Text>
    </Flex>
    <div className="mt-1.5 h-1 overflow-hidden rounded bg-chatbox-background-gray-secondary" aria-hidden="true">
      <div
        className="h-1 rounded bg-chatbox-tint-brand"
        style={{ width: `${of > 0 ? Math.max(1, (100 * usd) / of) : 0}%` }}
      />
    </div>
  </div>
)

/** What the models cost in a month, by the prices of the catalogue (see shared/spending.ts) */
export function RouteComponent() {
  const { t, i18n } = useTranslation()
  const months = useSpending((d) => d.months)
  const providers = useSettingsStore((s) => s.customProviders)
  const now = monthOf(Date.now())
  const [month, setMonth] = useState(now)
  useEffect(() => void loadSpending(), [])

  const first = Object.keys(months).sort()[0] ?? now
  const sums: MonthSums | undefined = months[month]
  const total = sums ? sumUsd(sums) : 0
  const [year, number] = month.split('-').map(Number)
  const title = new Date(year, number - 1, 1).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' })

  const models = Object.entries(sums?.models ?? {})
    .filter(([, m]) => m.usd > 0)
    .sort((a, b) => b[1].usd - a[1].usd)
  const nameOf = (key: string) => {
    const at = key.indexOf('/')
    const own = providers?.find((p) => p.id === key.slice(0, at))
    return own ? `${own.name}/${key.slice(at + 1)}` : key
  }
  const purposes: [Purpose, string][] = [
    ['answer', t('Answers in chats')],
    ['agent', t('Agent and expert')],
    ['task', t('Tasks and reactions')],
    ['service', t('Names, compaction, notes')],
  ]
  const uses = purposes.flatMap(([p, name]) => (sums?.usd[p] ? [{ name, usd: sums.usd[p] ?? 0 }] : []))
  uses.sort((a, b) => b.usd - a.usd)
  const left = sums ? notCounted(sums, t) : undefined

  return (
    <Stack p="md" gap="lg" maw={720} data-testid="spending">
      <Title order={5}>{t('Spending')}</Title>
      <div>
        <Flex align="center" gap="xs" ml={-8}>
          <ActionIcon
            variant="subtle"
            color="chatbox-secondary"
            size={36}
            aria-label={t('Previous month') ?? undefined}
            disabled={month <= first}
            onClick={() => setMonth(shift(month, -1))}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Text size="sm" c="chatbox-secondary" className="first-letter:uppercase">
            {title}
          </Text>
          <ActionIcon
            variant="subtle"
            color="chatbox-secondary"
            size={36}
            aria-label={t('Next month') ?? undefined}
            disabled={month >= now}
            onClick={() => setMonth(shift(month, 1))}
          >
            <IconChevronRight size={18} />
          </ActionIcon>
        </Flex>
        <Text fz={34} fw={600} lh={1.25} className="tabular-nums" data-testid="month-total">
          {total > 0 ? `≈ ${formatUsd(total)}` : '–'}
        </Text>
        <Text size="sm" c="chatbox-tertiary">
          {[
            total <= 0 ? t('Nothing with a known price this month.') : undefined,
            (sums?.saved ?? 0) > 0.005
              ? t('The cache saved ≈ {{usd}}.', { usd: formatUsd(sums?.saved ?? 0) })
              : undefined,
            left,
          ]
            .filter(Boolean)
            .join(' ')}
        </Text>
      </div>
      {models.length > 0 && (
        <div>
          <Text size="xs" fw={500} c="chatbox-tertiary">
            {t('By model')}
          </Text>
          {models.map(([key, m]) => (
            <Bar
              key={key}
              name={nameOf(key)}
              hint={m.answers > 0 ? (t('answers: {{count}}', { count: m.answers }) ?? undefined) : undefined}
              usd={m.usd}
              of={models[0][1].usd}
            />
          ))}
        </div>
      )}
      {uses.length > 0 && (
        <div>
          <Text size="xs" fw={500} c="chatbox-tertiary">
            {t('What for')}
          </Text>
          {uses.map((u) => (
            <Bar key={u.name} name={u.name} usd={u.usd} of={uses[0].usd} />
          ))}
        </div>
      )}
      <Text size="xs" c="chatbox-tertiary">
        {t(
          'An estimate by the prices of the models.dev catalogue; the exact bill is with the provider. It is counted from the version that brought this page, and kept only on this computer. Web search, pictures and the building of knowledge bases are not in it.'
        )}
      </Text>
    </Stack>
  )
}
