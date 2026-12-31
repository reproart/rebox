import { Button, Flex, Text } from '@mantine/core'
import type { Message, Session } from '@shared/types'
import { offersWebSearch } from '@shared/web-offer'
import { IconWorldWww } from '@tabler/icons-react'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { defaultWebBrowsing } from '@/stores/session/utils'
import { regenerateInNewFork } from '@/stores/sessionActions'
import { useSettingsStore } from '@/stores/settingsStore'
import { uiStore, useUIStore } from '@/stores/uiStore'

/** Under the last answer, when it was given without web search and may need it (see shared/web-offer.ts) */
export const WebSearchOffer: FC<{ session: Session; msg: Message }> = ({ session, msg }) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const chosen = useUIStore((s) => s.sessionWebBrowsingMap[session.id])
  const forNewChats = useSettingsStore((s) => s.newChatsWebSearch)
  // in line with the text of the answer: it starts after the avatar
  const afterAvatar = useSettingsStore((s) => s.showAvatar !== false && s.messageLayout !== 'bubble')
  const webIsOn = chosen ?? defaultWebBrowsing(forNewChats, session.settings?.provider)

  const index = session.messages.findIndex((m) => m.id === msg.id)
  if (webIsOn || busy || index < 1 || (session.type && session.type !== 'chat')) return null
  if (!offersWebSearch(msg, session.messages[index - 1])) return null

  return (
    <Flex
      align="center"
      gap="sm"
      wrap="wrap"
      pl={afterAvatar ? 56 : 'md'}
      pr="md"
      pb="sm"
      data-testid="web-search-offer"
    >
      <Text size="xs" c="chatbox-tertiary">
        {t('Web search is off in this chat.')}
      </Text>
      <Button
        size="compact-xs"
        variant="light"
        leftSection={<ScalableIcon icon={IconWorldWww} size={14} />}
        onClick={() => {
          setBusy(true)
          uiStore.getState().setSessionWebBrowsing(session.id, true)
          void regenerateInNewFork(session.id, msg).finally(() => setBusy(false))
        }}
      >
        {t('Turn on search and answer again')}
      </Button>
    </Flex>
  )
}
