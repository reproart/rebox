/** biome-ignore-all lint/style/noNonNullAssertion: <todo> */
import { Flex, NumberInput, Select, Stack, Switch, Text, Title } from '@mantine/core'
import { SystemProviders } from '@shared/defaults'
import { IconSelector } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { forwardRef, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import ModelSelector from '@/components/ModelSelector'
import { useMyCopilots } from '@/hooks/useCopilots'
import { DEFAULT_EXPERT_CALLS_PER_DAY } from '@/packages/model-calls/toolsets/expert'
import { enrichModelsFromRegistry, useModelRegistryVersion } from '@/packages/model-registry'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/default-models')({
  component: RouteComponent,
})

export function RouteComponent() {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)
  const { copilots: myCopilots } = useMyCopilots()

  return (
    <Stack p="md" gap="xl">
      <Title order={5}>{t('Default Models')}</Title>

      <Stack gap="xs">
        <Text fw={600}>{t('Default Chat Model')}</Text>

        <ModelSelector
          position="bottom-start"
          transitionProps={{
            transition: 'fade-down',
            duration: 200,
          }}
          keepMounted
          width={320}
          showAuto={true}
          autoText={t('Auto (Use Last Used)')!}
          selectedProviderId={settings.defaultChatModel?.provider}
          selectedModelId={settings.defaultChatModel?.model}
          searchPosition="top"
          onSelect={(provider, model) => {
            setSettings({
              defaultChatModel:
                provider && model
                  ? {
                      provider,
                      model,
                    }
                  : undefined,
            })
          }}
        >
          <ModelSelectContent
            autoText={t('Auto (Use Last Used)')!}
            provider={settings.defaultChatModel?.provider}
            model={settings.defaultChatModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t('Chatbox will use this model as the default for new chats.')}
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('Default Thread Naming Model')}</Text>

        <ModelSelector
          position="bottom-start"
          width={320}
          showAuto={true}
          autoText={t('Auto (Use Chat Model)')!}
          selectedProviderId={settings.threadNamingModel?.provider}
          selectedModelId={settings.threadNamingModel?.model}
          searchPosition="top"
          onSelect={(provider, model) =>
            setSettings({
              threadNamingModel:
                provider && model
                  ? {
                      provider,
                      model,
                    }
                  : undefined,
            })
          }
        >
          <ModelSelectContent
            autoText={t('Auto (Use Chat Model)')!}
            provider={settings.threadNamingModel?.provider}
            model={settings.threadNamingModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t('Chatbox will automatically use this model to rename threads.')}
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('Search Term Construction Model')}</Text>

        <ModelSelector
          position="bottom-start"
          width={320}
          showAuto={true}
          autoText={t('Auto (Use Chat Model)')!}
          selectedProviderId={settings.searchTermConstructionModel?.provider}
          selectedModelId={settings.searchTermConstructionModel?.model}
          searchPosition="top"
          onSelect={(provider, model) =>
            setSettings({
              searchTermConstructionModel:
                provider && model
                  ? {
                      provider,
                      model,
                    }
                  : undefined,
            })
          }
        >
          <ModelSelectContent
            autoText={t('Auto (Use Chat Model)')!}
            provider={settings.searchTermConstructionModel?.provider}
            model={settings.searchTermConstructionModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t('Chatbox will automatically use this model to construct search term.')}
        </Text>
      </Stack>
      <Stack gap="xs">
        <Text fw={600}>{t('OCR Model')}</Text>

        <ModelSelector
          position="bottom-start"
          showAuto={true}
          autoText={settings.licenseKey ? t('Auto (Use Chatbox AI)')! : t('None')!}
          width={320}
          modelFilter={(model) => model.capabilities?.includes('vision') ?? false}
          selectedProviderId={settings.ocrModel?.provider}
          selectedModelId={settings.ocrModel?.model}
          searchPosition="top"
          onSelect={(provider, model) =>
            setSettings({
              ocrModel:
                provider && model
                  ? {
                      provider,
                      model,
                    }
                  : undefined,
            })
          }
        >
          <ModelSelectContent
            autoText={settings.licenseKey ? t('Auto (Use Chatbox AI)')! : t('None')!}
            provider={settings.ocrModel?.provider}
            model={settings.ocrModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t('Chatbox OCRs images with this model and sends the text to models without image support.')}
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('Agent Model')}</Text>

        <ModelSelector
          position="bottom-start"
          width={320}
          showAuto={true}
          autoText={t('Auto (Use Chat Model)')!}
          selectedProviderId={settings.agentModel?.provider}
          selectedModelId={settings.agentModel?.model}
          searchPosition="top"
          onSelect={(provider, model) =>
            setSettings({ agentModel: provider && model ? { provider, model } : undefined })
          }
        >
          <ModelSelectContent
            autoText={t('Auto (Use Chat Model)')!}
            provider={settings.agentModel?.provider}
            model={settings.agentModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t(
            'The chat hands bulky work (reading many files, searching) to an agent that starts with a clean context and returns only the result. The agent runs on this model.'
          )}
        </Text>

        <Select
          maw={320}
          size="xs"
          label={t('Agent instructions')}
          data={[
            { value: '', label: t('Default') },
            ...myCopilots.map((c) => ({ value: c.id, label: c.name || t('Untitled') })),
          ]}
          value={myCopilots.some((c) => c.id === settings.agentCopilotId) ? settings.agentCopilotId : ''}
          onChange={(value) => setSettings({ agentCopilotId: value || undefined })}
          allowDeselect={false}
        />
        <Text c="chatbox-tertiary" size="xs">
          {t(
            "The prompt of a copilot from My Copilots is added to the agent's own instructions, for example a style of report or rules for a project."
          )}
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('Expert Model')}</Text>

        <ModelSelector
          position="bottom-start"
          width={320}
          showAuto={true}
          autoText={t('None')!}
          selectedProviderId={settings.expertModel?.provider}
          selectedModelId={settings.expertModel?.model}
          searchPosition="top"
          onSelect={(provider, model) =>
            setSettings({ expertModel: provider && model ? { provider, model } : undefined })
          }
        >
          <ModelSelectContent
            autoText={t('None')!}
            provider={settings.expertModel?.provider}
            model={settings.expertModel?.model}
          />
        </ModelSelector>

        <Text c="chatbox-tertiary" size="xs">
          {t(
            'A strong model the chat and the agent can consult to check an answer, a calculation or code. It does not see the conversation, only the question and the context the model sends.'
          )}
        </Text>

        {settings.expertModel && (
          <Stack gap="xs" mt={4}>
            <NumberInput
              label={t('Expert calls per day')}
              description={t('0 means no limit')}
              min={0}
              max={1000}
              w={320}
              value={settings.expert?.maxCallsPerDay ?? DEFAULT_EXPERT_CALLS_PER_DAY}
              onChange={(value) =>
                setSettings((draft) => {
                  draft.expert = {
                    confirm: draft.expert?.confirm ?? false,
                    maxCallsPerDay: typeof value === 'number' ? value : DEFAULT_EXPERT_CALLS_PER_DAY,
                  }
                })
              }
            />
            <Switch
              label={t('Ask before sending a question to the expert')}
              description={t(
                'Shows what will be sent. Useful when the expert is a cloud model and the chat works with your files.'
              )}
              checked={settings.expert?.confirm ?? false}
              onChange={(event) => {
                const confirm = event.currentTarget.checked
                setSettings((draft) => {
                  draft.expert = {
                    maxCallsPerDay: draft.expert?.maxCallsPerDay ?? DEFAULT_EXPERT_CALLS_PER_DAY,
                    confirm,
                  }
                })
              }}
            />
          </Stack>
        )}
      </Stack>
    </Stack>
  )
}

const ModelSelectContent = forwardRef<
  HTMLButtonElement,
  { provider?: string; model?: string; autoText?: string; onClick?: () => void }
>(({ provider, model, autoText, onClick }, ref) => {
  useModelRegistryVersion()

  const { t } = useTranslation()
  const customProviders = useSettingsStore((state) => state.customProviders)
  const providers = useSettingsStore((state) => state.providers)
  const modelOptions = useMemo(() => {
    if (!provider) return []
    const rawModels =
      providers?.[provider]?.models ||
      SystemProviders().find((candidate) => candidate.id === provider)?.defaultSettings?.models ||
      []
    return enrichModelsFromRegistry(rawModels, provider)
  }, [provider, providers])
  const displayText = useMemo(
    () =>
      !provider || !model
        ? autoText || t('Auto')
        : ([...SystemProviders(), ...(customProviders || [])].find((p) => p.id === provider)?.name || provider) +
          '/' +
          (modelOptions.find((candidate) => candidate.modelId === model)?.nickname || model),
    [provider, model, autoText, t, customProviders, modelOptions]
  )
  return (
    <Flex
      ref={ref}
      px={12}
      py={6}
      component="button"
      align="center"
      c="chatbox-tertiary"
      w={320}
      className="border-solid border border-chatbox-border-primary rounded-sm cursor-pointer bg-transparent"
      onClick={onClick}
    >
      <Text span flex={1} className=" text-left">
        {displayText}
      </Text>
      <ScalableIcon icon={IconSelector} className=" text-inherit" />
    </Flex>
  )
})
