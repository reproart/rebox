import { Button, Collapse, Flex, MultiSelect, NumberInput, SegmentedControl, Select, Stack, Text } from '@mantine/core'
import type { CopilotProfile } from '@shared/types'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { ModelSelector } from '@/components/ModelSelector'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useProviders } from '@/hooks/useProviders'
import { useZimLibrary } from '@/hooks/zim'
import { BUILTIN_MCP_SERVERS } from '@/packages/mcp/builtin'
import { cleanProfile } from '@/packages/copilot-profile'
import { useSettingsStore } from '@/stores/settingsStore'
import { THINKING_LEVELS } from '@shared/models/thinking'

/**
 * What a chat started from this copilot is set up with, besides the prompt (see CopilotProfile). Everything
 * defaults to "as in the settings"; a profile only picks among what the user already has, and cannot switch a
 * tool server on or give access to a folder.
 */

type Tri = 'default' | 'on' | 'off'
const triOf = (v: boolean | undefined): Tri => (v === undefined ? 'default' : v ? 'on' : 'off')

export function CopilotProfileEditor(props: {
  value?: CopilotProfile
  onChange: (profile: CopilotProfile | undefined) => void
}) {
  const { t } = useTranslation()
  const profile = props.value ?? {}
  const [open, setOpen] = useState(() => cleanProfile(profile) !== undefined)
  const { providers } = useProviders()
  const { data: knowledgeBases } = useKnowledgeBases()
  const { status: zim } = useZimLibrary()
  const mcp = useSettingsStore((s) => s.mcp)

  const set = (patch: Partial<CopilotProfile>) => props.onChange(cleanProfile({ ...profile, ...patch }))
  const unset = (...keys: (keyof CopilotProfile)[]) => {
    const next = { ...profile }
    for (const k of keys) delete next[k]
    props.onChange(cleanProfile(next))
  }

  const modelName = (() => {
    if (!profile.provider || !profile.modelId) return t('As in the settings')
    const provider = providers.find((p) => p.id === profile.provider)
    const model = provider?.models?.find((m) => m.modelId === profile.modelId)
    return `${provider?.name ?? profile.provider} · ${model?.nickname ?? profile.modelId}`
  })()

  const servers = [
    ...BUILTIN_MCP_SERVERS.map((s) => ({ value: s.id, label: s.label })),
    ...(mcp?.servers ?? []).map((s) => ({ value: s.id, label: s.name })),
  ]
  const zimBooks = zim?.books ?? []

  return (
    <Stack gap="xs">
      <Button
        variant="subtle"
        size="xs"
        px={0}
        justify="flex-start"
        onClick={() => setOpen((v) => !v)}
        leftSection={<ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={14} />}
      >
        {t('Chat settings of this copilot')}
        {cleanProfile(profile) ? ' •' : ''}
      </Button>
      <Collapse in={open}>
        <Stack gap="sm" pl="sm" className="border-0 border-l border-solid border-chatbox-border-primary">
          <Text size="xs" c="chatbox-tertiary">
            {t(
              'A chat started from this copilot gets these settings. What is left as in the settings follows the app. A copilot can only choose among what you already have: it cannot switch a tool server on or give access to a folder.'
            )}
          </Text>

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('Model')}
            </Text>
            <Flex gap="xs" align="center">
              <ModelSelector
                selectedProviderId={profile.provider}
                selectedModelId={profile.modelId}
                onSelect={(provider, modelId) => set({ provider, modelId })}
              >
                <Button variant="default" size="xs">
                  {modelName}
                </Button>
              </ModelSelector>
              {profile.modelId && (
                <Button variant="subtle" size="xs" onClick={() => unset('provider', 'modelId')}>
                  {t('Reset')}
                </Button>
              )}
            </Flex>
          </Stack>

          <Flex gap="md" wrap="wrap">
            <Select
              label={t('Thinking level')}
              size="xs"
              w={160}
              clearable
              placeholder={t('As in the settings') || ''}
              data={THINKING_LEVELS.map((level) => ({ value: level, label: level }))}
              value={profile.thinkingLevel ?? null}
              onChange={(v) =>
                v ? set({ thinkingLevel: v as CopilotProfile['thinkingLevel'] }) : unset('thinkingLevel')
              }
            />
            <NumberInput
              label={t('Temperature')}
              size="xs"
              w={160}
              min={0}
              max={2}
              step={0.1}
              decimalScale={1}
              placeholder={t('As in the settings') || ''}
              value={profile.temperature ?? ''}
              onChange={(v) => (typeof v === 'number' ? set({ temperature: v }) : unset('temperature'))}
            />
          </Flex>

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('Web search')}
            </Text>
            <SegmentedControl
              size="xs"
              value={triOf(profile.webBrowsing)}
              onChange={(v) => (v === 'default' ? unset('webBrowsing') : set({ webBrowsing: v === 'on' }))}
              data={[
                { value: 'default', label: t('As in the settings') },
                { value: 'on', label: t('On') },
                { value: 'off', label: t('Off') },
              ]}
            />
          </Stack>

          <MultiSelect
            label={t('Knowledge Base')}
            size="xs"
            placeholder={t('None') || ''}
            data={(knowledgeBases ?? []).map((kb) => ({ value: String(kb.id), label: kb.name }))}
            value={(profile.knowledgeBases ?? []).map((kb) => String(kb.id))}
            onChange={(ids) =>
              set({
                knowledgeBases: (knowledgeBases ?? [])
                  .filter((kb) => ids.includes(String(kb.id)))
                  .map((kb) => ({ id: kb.id, name: kb.name })),
              })
            }
          />

          {zimBooks.length > 0 && (
            <MultiSelect
              label={t('Offline libraries')}
              size="xs"
              placeholder={t('None') || ''}
              data={zimBooks.map((b) => ({ value: b.id, label: b.title }))}
              value={(profile.zimBooks ?? []).map((b) => b.id)}
              onChange={(ids) =>
                set({
                  zimBooks: zimBooks
                    .filter((b) => ids.includes(b.id))
                    .map((b) => ({ id: b.id, title: b.title, language: b.language, date: b.date })),
                })
              }
            />
          )}

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('Memory of earlier conversations')}
            </Text>
            <SegmentedControl
              size="xs"
              value={profile.chatMemory ?? 'default'}
              onChange={(v) =>
                v === 'default' ? unset('chatMemory') : set({ chatMemory: v as CopilotProfile['chatMemory'] })
              }
              data={[
                { value: 'default', label: t('As in the settings') },
                { value: 'off', label: t('Off') },
                { value: 'chat', label: t('This chat') },
                { value: 'all', label: t('All chats') },
              ]}
            />
          </Stack>

          {profile.mcpServers?.length === 0 ? (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t('Tool servers (MCP)')}
              </Text>
              <Flex gap="xs" align="center">
                <Text size="xs">{t('No tool servers in chats of this copilot')}</Text>
                <Button variant="subtle" size="xs" onClick={() => unset('mcpServers')}>
                  {t('Reset')}
                </Button>
              </Flex>
            </Stack>
          ) : (
            <Stack gap={4}>
              <MultiSelect
                label={t('Tool servers (MCP)')}
                size="xs"
                description={t(
                  'Empty: all that are on in the settings. Chosen: only these, of those that are on; a server that is off stays off.'
                )}
                placeholder={t('All that are on') || ''}
                data={servers}
                value={profile.mcpServers ?? []}
                onChange={(ids) => (ids.length > 0 ? set({ mcpServers: ids }) : unset('mcpServers'))}
              />
              <Flex>
                <Button variant="subtle" size="xs" px={0} onClick={() => set({ mcpServers: [] })}>
                  {t('No tool servers at all')}
                </Button>
              </Flex>
            </Stack>
          )}
        </Stack>
      </Collapse>
    </Stack>
  )
}
