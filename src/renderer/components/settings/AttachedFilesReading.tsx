import { Anchor, Button, Flex, PasswordInput, Stack, Text } from '@mantine/core'
import type { DocumentParserConfig, DocumentParserType } from '@shared/types/settings'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChoiceRow } from '@/components/settings/rows'
import platform from '@/platform'
import { getPlatformDefaultDocumentParser, useSettingsStore } from '@/stores/settingsStore'

/** There is a choice only in the desktop app */
export const canChooseReading = () => platform.type === 'desktop'

/**
 * What reads the PDF and Office files attached to a chat. The default does for nearly everyone, so it is folded away at
 * the end of the chat settings. A knowledge base has a choice of its own, made when it is created.
 */
export const AttachedFilesReading: FC = () => {
  const { t } = useTranslation()
  const extension = useSettingsStore((s) => s.extension)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const reading = extension?.documentParser ?? getPlatformDefaultDocumentParser()
  const token = reading.mineru?.apiToken ?? ''
  const [testing, setTesting] = useState(false)
  const [works, setWorks] = useState<boolean>()

  const change = (next: Partial<DocumentParserConfig>) => {
    setWorks(undefined)
    setSettings({ extension: { ...extension, documentParser: { ...reading, ...next } } })
  }
  const test = async () => {
    setTesting(true)
    setWorks(undefined)
    try {
      setWorks((await platform.getKnowledgeBaseController().testMineruConnection(token)).success)
    } catch {
      setWorks(false)
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <ChoiceRow<DocumentParserType>
        name={t('PDF and Office files are read by')}
        hint={
          reading.type === 'mineru'
            ? t('The files you attach are uploaded to MinerU, a cloud service of another company. It needs a token.')
            : t('Reads the common file types on this computer, for free.')
        }
        value={reading.type}
        options={[
          { value: 'local', label: t('This computer') },
          { value: 'mineru', label: 'MinerU' },
        ]}
        onChange={(type) => change({ type })}
      />
      {reading.type === 'mineru' && (
        <Stack gap={4} py={6}>
          <Flex align="flex-end" gap="xs">
            <PasswordInput
              flex={1}
              maw={360}
              label={t('MinerU API Token')}
              value={token}
              onChange={(e) => change({ mineru: { apiToken: e.currentTarget.value } })}
              error={works === false}
            />
            <Button variant="light" onClick={() => void test()} loading={testing} disabled={!token.trim()}>
              {t('Check')}
            </Button>
          </Flex>
          {works !== undefined && (
            <Text size="xs" c={works ? 'chatbox-success' : 'chatbox-error'}>
              {works ? t('Connection successful!') : t('API key invalid!')}
            </Text>
          )}
          <Anchor
            component="button"
            type="button"
            size="xs"
            className="self-start"
            onClick={() => platform.openLink('https://mineru.net/apiManage')}
          >
            {t('Get API Token')}
          </Anchor>
        </Stack>
      )}
    </>
  )
}
