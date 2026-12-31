import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Checkbox, Flex, Stack, Text } from '@mantine/core'
import { IconSelector } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { ImageInStorage } from '@/components/Image'
import { ImageModelSelect } from '@/components/ImageModelSelect'
import { useImageModelGroups } from '@/hooks/useImageModelGroups'
import type { DrawPictureAnswer, DrawPictureAsk } from '@/packages/core/pictures-access'
import { chatPictureModel } from '@/packages/image-models'
import { useSettingsStore } from '@/stores/settingsStore'

/** Before the model draws in a chat: what, from which picture, with which model. The model can be changed here for good. */
const DrawPicture = NiceModal.create(({ prompt, sourceKey }: DrawPictureAsk) => {
  const modal = useModal()
  const { t } = useTranslation()
  const [always, setAlways] = useState(false)
  const groups = useImageModelGroups()
  const chosen = useSettingsStore((s) => s.chatPictureModel)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const model = chatPictureModel(groups, chosen)

  const answer = (value: DrawPictureAnswer) => {
    modal.resolve(value)
    void modal.hide()
  }

  return (
    <AdaptiveModal
      opened={modal.visible}
      onClose={() => answer({ draw: false })}
      centered
      size="md"
      title={sourceKey ? t('Change the picture?') : t('Draw a picture?')}
    >
      <Stack gap="sm">
        <Flex gap="sm" align="flex-start">
          {sourceKey && (
            <div className="flex-none" style={{ width: 96, height: 96 }}>
              <ImageInStorage storageKey={sourceKey} className="h-full w-full rounded object-contain" />
            </div>
          )}
          <Text
            size="sm"
            className="max-h-[40vh] flex-1 overflow-y-auto whitespace-pre-wrap break-words"
            data-testid="draw-prompt"
          >
            {prompt}
          </Text>
        </Flex>
        <Flex align="center" gap="xs" wrap="wrap">
          <Text size="sm" c="chatbox-tertiary">
            {t('Picture model')}
          </Text>
          <ImageModelSelect
            modelGroups={groups}
            position="bottom-start"
            onSelect={(provider, m) => setSettings({ chatPictureModel: { provider, model: m } })}
          >
            <Flex
              align="center"
              gap={4}
              className="cursor-pointer rounded-md px-2 py-1 hover:bg-chatbox-background-gray-secondary"
              data-testid="draw-model"
            >
              <Text size="sm">{model?.name ?? t('No models available')}</Text>
              <ScalableIcon icon={IconSelector} size={14} />
            </Flex>
          </ImageModelSelect>
        </Flex>
        <Text size="xs" c="chatbox-tertiary">
          {t('The provider of the model charges for each picture.')}
        </Text>
        <Checkbox
          size="xs"
          label={t('Do not ask again in this chat until the app is restarted')}
          checked={always}
          onChange={(e) => setAlways(e.currentTarget.checked)}
        />
      </Stack>
      <AdaptiveModal.Actions>
        <Button variant="subtle" color="chatbox-gray" onClick={() => answer({ draw: false })}>
          {t('No')}
        </Button>
        <Button disabled={!model} onClick={() => answer({ draw: true, always })} data-autofocus>
          {sourceKey ? t('Change') : t('Draw')}
        </Button>
      </AdaptiveModal.Actions>
    </AdaptiveModal>
  )
})

export default DrawPicture
