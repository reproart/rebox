import { Button, Paper, Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { navigateToSettings } from '@/modals/Settings'
import type { HomeWelcomeCardMode } from '@/utils/homeWelcomeCard'

/** Shown while no model provider is set up: Rebox has no service of its own to log in to */
export function WelcomeCard(props: { mode: HomeWelcomeCardMode; className?: string }) {
  const { mode, className } = props
  const { t } = useTranslation()
  if (mode === 'none') {
    return null
  }
  return (
    <Paper
      radius="md"
      withBorder
      py="md"
      px="sm"
      className={`bg-white/40 dark:bg-zinc-900/40 backdrop-blur-md ${className || ''}`}
    >
      <Stack gap="sm" align="center">
        <Text fw={600} className="text-center">
          {t('Welcome to Rebox!')}
        </Text>
        <Text size="xs" c="chatbox-tertiary" className="text-center">
          {t('Add a model provider to start: a cloud API key or a local server such as Ollama or LM Studio.')}
        </Text>
        <Button size="xs" h={32} miw={160} fw={600} onClick={() => navigateToSettings('/provider')}>
          {t('Set up a provider')}
        </Button>
      </Stack>
    </Paper>
  )
}
