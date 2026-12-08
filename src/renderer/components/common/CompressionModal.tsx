import { Button, Stack, Text } from '@mantine/core'
import type { Session } from '@shared/types/session'
import { useTranslation } from 'react-i18next'
import { runCompactionWithUIState } from '@/packages/context-management/compaction'
import { AdaptiveModal } from './AdaptiveModal'

interface CompressionModalProps {
  opened: boolean
  onClose: () => void
  session: Session
}

export function CompressionModal({ opened, onClose, session }: CompressionModalProps) {
  const { t } = useTranslation()

  const handleConfirm = () => {
    onClose()
    void runCompactionWithUIState(session.id, { force: true })
  }

  return (
    <AdaptiveModal opened={opened} onClose={onClose} title={t('Compress Conversation')} centered size="md">
      <Stack gap="md">
        <Text>
          {t(
            'This will summarize the earlier part of the conversation for the model; the latest exchanges stay as they are. Your chat stays whole. Continue?'
          )}
        </Text>
        <AdaptiveModal.Actions>
          <AdaptiveModal.CloseButton onClick={onClose} />
          <Button onClick={handleConfirm}>{t('Confirm')}</Button>
        </AdaptiveModal.Actions>
      </Stack>
    </AdaptiveModal>
  )
}
