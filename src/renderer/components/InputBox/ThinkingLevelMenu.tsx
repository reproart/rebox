import { Menu, Text, UnstyledButton } from '@mantine/core'
import { THINKING_LEVELS, type ThinkingLevel } from '@shared/models/thinking'
import { IconBulb, IconBulbOff, IconCheck } from '@tabler/icons-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'

const LABELS: Record<ThinkingLevel, string> = {
  auto: 'Model default',
  off: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

/** Unified reasoning level for the chat (see shared/models/thinking.ts); shown for reasoning models */
export const ThinkingLevelMenu: FC<{
  level: ThinkingLevel
  onChange: (level: ThinkingLevel) => void
  iconSize: number
}> = ({ level, onChange, iconSize }) => {
  const { t } = useTranslation()
  const active = level === 'low' || level === 'medium' || level === 'high'
  const Icon = level === 'off' ? IconBulbOff : IconBulb
  return (
    <Menu position="top" shadow="md" withArrow width={200}>
      <Menu.Target>
        <UnstyledButton
          aria-label={t('Thinking level')}
          title={`${t('Thinking level')}: ${t(LABELS[level])}`}
          className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--chatbox-background-tertiary)] transition-colors"
        >
          <Icon
            size={iconSize}
            strokeWidth={1.5}
            className={active ? 'text-[var(--chatbox-tint-brand)]' : 'text-[var(--rebox-icon)]'}
          />
          {level !== 'auto' && (
            <Text span size="xs" c={active ? 'chatbox-brand' : 'chatbox-tertiary'}>
              {t(LABELS[level])}
            </Text>
          )}
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label fw={600}>{t('Thinking level')}</Menu.Label>
        {THINKING_LEVELS.map((l) => (
          <Menu.Item
            key={l}
            onClick={() => onChange(l)}
            rightSection={l === level ? <IconCheck size={14} color="var(--chatbox-tint-brand)" /> : null}
          >
            <Text size="sm" c={l === level ? 'chatbox-brand' : undefined}>
              {t(LABELS[l])}
            </Text>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  )
}
