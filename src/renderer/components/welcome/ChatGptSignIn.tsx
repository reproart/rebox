import { Badge, Button, Flex, Loader, Paper, Text } from '@mantine/core'
import { CHATGPT_PROVIDER } from '@shared/welcome'
import { IconCheck, IconLogin } from '@tabler/icons-react'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOAuth } from '@/hooks/useOAuth'

const CANCELLED = 'Login cancelled'

/**
 * Signing in with a ChatGPT account in the welcome setup: no key to get and nothing to pay, so it stands first. The
 * same sign-in as in the settings of OpenAI.
 */
export const ChatGptSignIn: FC<{ onSignedIn: () => void }> = ({ onSignedIn }) => {
  const { t } = useTranslation()
  const { isDesktop, hasOAuth, loginCallback, cancel } = useOAuth(CHATGPT_PROVIDER)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!isDesktop) return null

  const signIn = async () => {
    setWaiting(true)
    setError(null)
    const result = await loginCallback()
    setWaiting(false)
    if (result.success) onSignedIn()
    else if (result.error?.includes('EADDRINUSE')) {
      setError(
        t('Another sign-in to ChatGPT is open on this computer, perhaps in Codex. Finish or close it, and try again.')
      )
    } else if (result.error !== CANCELLED) setError(result.error || t('Login failed'))
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="chatgpt-sign-in">
      <Text fw={600} mb={4}>
        ChatGPT
      </Text>
      <Text size="xs" c="chatbox-tertiary" mb={6}>
        {t(
          'No key needed: sign in with your ChatGPT account, a free one will do. Answers count towards the limits of your plan.'
        )}
      </Text>
      <Flex gap="xs" align="center" mih={36} wrap="wrap">
        {hasOAuth ? (
          <Badge color="green" variant="light" leftSection={<IconCheck size={12} />}>
            {t('Logged in')}
          </Badge>
        ) : waiting ? (
          <>
            <Loader size="xs" />
            <Text size="sm" c="chatbox-tertiary">
              {t('Finish signing in in your browser…')}
            </Text>
            <Button variant="subtle" size="compact-sm" onClick={() => void cancel()}>
              {t('Cancel')}
            </Button>
          </>
        ) : (
          <Button variant="light" leftSection={<IconLogin size={16} />} onClick={() => void signIn()}>
            {t('Sign in with ChatGPT')}
          </Button>
        )}
      </Flex>
      {error && (
        <Text size="xs" c="red" mt={4}>
          {error}
        </Text>
      )}
    </Paper>
  )
}
