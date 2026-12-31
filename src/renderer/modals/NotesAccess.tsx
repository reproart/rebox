import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'

/** Asked once, after the first saved note (see packages/notes-access.ts). Closing it is "not now". */
const NotesAccess = NiceModal.create(() => {
  const modal = useModal()
  const { t } = useTranslation()
  const answer = (allowed: boolean) => {
    modal.resolve(allowed)
    void modal.hide()
  }

  return (
    <AdaptiveModal opened={modal.visible} onClose={() => answer(false)} centered title={t('The note is saved')}>
      <Text size="sm">{t('May the model search your notes when you refer to them?')}</Text>
      <Text size="xs" c="chatbox-tertiary" mt="xs">
        {t(
          'What it reads is sent to the model provider like any message. You can change this at any time in Settings → Chat Settings.'
        )}
      </Text>
      <AdaptiveModal.Actions>
        <Button variant="default" onClick={() => answer(false)}>
          {t('Not now')}
        </Button>
        <Button onClick={() => answer(true)}>{t('Allow')}</Button>
      </AdaptiveModal.Actions>
    </AdaptiveModal>
  )
})

export default NotesAccess
