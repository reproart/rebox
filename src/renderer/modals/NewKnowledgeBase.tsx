import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Select, Stack, Text, TextInput } from '@mantine/core'
import { LOCAL_EMBEDDING_MODEL_STRING } from '@shared/local-embeddings'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { LocalEmbeddingsCard } from '@/components/knowledge-base/LocalEmbeddingsCard'
import { useProviders } from '@/hooks/useProviders'
import { createBaseFromFiles } from '@/packages/knowledge-base-files'
import { toastError } from '@/packages/toast'
import * as toastActions from '@/stores/toastActions'

/**
 * A knowledge base from files, without the settings: a name, and how to search it. The offline model is taken when it is
 * there. A provider's model is never taken silently: the text of the files goes to that provider.
 */
const NewKnowledgeBase = NiceModal.create(({ files }: { files: File[] }) => {
  const modal = useModal()
  const { t } = useTranslation()
  const { providers } = useProviders()
  const [name, setName] = useState(() => (files[0]?.name ?? '').replace(/\.[^.]+$/, ''))
  const [local, setLocal] = useState<boolean | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const onInstalledChange = useCallback((installed: boolean) => setLocal(installed), [])

  const online = useMemo(
    () =>
      providers.flatMap((p) =>
        (p.models ?? [])
          .filter((m) => m.type === 'embedding')
          .map((m) => ({ value: `${p.id}:${m.modelId}`, label: `${p.name} | ${m.nickname || m.modelId}` }))
      ),
    [providers]
  )
  const model = chosen ?? (local ? LOCAL_EMBEDDING_MODEL_STRING : null)

  const close = (made?: { id: number; name: string }) => {
    modal.resolve(made)
    void modal.hide()
  }
  const make = async () => {
    if (!model || !name.trim()) return
    setBusy(true)
    try {
      const made = await createBaseFromFiles({ name: name.trim(), embeddingModel: model, files })
      if (made.failed.length > 0) {
        toastError(t('Could not be added: {{names}}', { names: made.failed.join(', ') }))
      }
      if (made.failed.length < files.length) {
        toastActions.add(t('The base is on in this chat. Its files are being read in the background.'), 5000)
      }
      close({ id: made.id, name: made.name })
    } catch (error) {
      toastError(t('Failed to create knowledge base, Error: {{error}}', { error }))
      setBusy(false)
    }
  }

  return (
    <AdaptiveModal opened={modal.visible} onClose={() => close()} centered title={t('New knowledge base')}>
      <Stack gap="sm">
        <TextInput label={t('Name')} value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <Text size="xs" c="chatbox-tertiary" lineClamp={3}>
          {t('Files: {{count}}', { count: files.length })} · {files.map((f) => f.name).join(', ')}
        </Text>
        {/* the card also tells whether the offline model is there, so it stays mounted */}
        <div hidden={local !== false}>
          <Text size="sm" mb="xs">
            {t('To search the files by meaning, a model has to be downloaded once. It works on this computer.')}
          </Text>
          <LocalEmbeddingsCard onInstalledChange={onInstalledChange} />
        </div>
        {local === true && !chosen && (
          <Text size="xs" c="chatbox-tertiary">
            {t('The files are read and searched on this computer.')}
          </Text>
        )}
        {local === false && online.length > 0 && (
          <Select
            label={t("Or a provider's model")}
            description={t('The text of the files is then sent to this provider.')}
            data={online}
            value={chosen}
            onChange={setChosen}
            clearable
            comboboxProps={{ withinPortal: true }}
          />
        )}
      </Stack>
      <AdaptiveModal.Actions>
        <Button variant="default" onClick={() => close()}>
          {t('cancel')}
        </Button>
        <Button onClick={() => void make()} loading={busy} disabled={!model || !name.trim()}>
          {t('Create')}
        </Button>
      </AdaptiveModal.Actions>
    </AdaptiveModal>
  )
})

export default NewKnowledgeBase
