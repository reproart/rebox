import { Alert, Flex, NumberInput, Pill, Stack, Switch, Text } from '@mantine/core'
import { DEFAULT_MAX_TOOL_STEPS } from '@shared/types'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { revokeAllowedTool, trustServer, untrustServer } from '@/packages/mcp/approval'
import { builtinServerLabel } from '@/packages/mcp/builtin'
import { useMcpSettings, useSettingsStore } from '@/stores/settingsStore'

export const ToolPermissionsSection: FC = () => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const setSettings = useSettingsStore((state) => state.setSettings)

  const serverName = (id: string) => mcp.servers.find((s) => s.id === id)?.name ?? builtinServerLabel(id) ?? id
  const allowed = Object.entries(mcp.allowedTools ?? {}).filter(([, tools]) => tools.length > 0)

  return (
    <Stack gap="md">
      <div>
        <Text size="sm" fw={600} mb={4}>
          {t('Tool Permissions')}
        </Text>
        <Text size="xs" c="chatbox-tertiary">
          {t('Rebox asks before running MCP tools, so a model cannot change files or data without your approval.')}
        </Text>
      </div>

      <Switch
        size="sm"
        checked={mcp.autoApproveReadOnly !== false}
        onChange={(e) => {
          const checked = e.currentTarget.checked
          setSettings((draft) => {
            draft.mcp.autoApproveReadOnly = checked
          })
        }}
        label={t('Run read-only tools without asking')}
        description={t('Applies to tools the server marks as read-only.')}
      />

      {/* the user's own servers: no questions at all, for one of them or for every one */}
      <Stack gap={8}>
        <Text size="sm" fw={500}>
          {t('Run tools without asking')}
        </Text>
        <Text size="xs" c="chatbox-tertiary">
          {t(
            'For your own servers only. The built-in Files, Shell and Core servers keep their own confirmations whatever you choose here.'
          )}
        </Text>
        {mcp.servers.length === 0 ? (
          <Text size="xs" c="chatbox-tertiary">
            {t('You have no MCP servers of your own yet.')}
          </Text>
        ) : (
          mcp.servers.map((server) => (
            <Switch
              key={server.id}
              size="sm"
              data-testid={`trust-${server.id}`}
              label={server.name}
              disabled={mcp.autoApproveAll === true}
              checked={mcp.autoApproveAll === true || (mcp.trustedServers ?? []).includes(server.id)}
              onChange={(e) => (e.currentTarget.checked ? trustServer(server.id) : untrustServer(server.id))}
            />
          ))
        )}
        <Switch
          size="sm"
          mt={4}
          color="red"
          data-testid="auto-approve-all"
          checked={mcp.autoApproveAll === true}
          onChange={(e) => {
            const checked = e.currentTarget.checked
            setSettings((draft) => {
              draft.mcp.autoApproveAll = checked
            })
          }}
          label={t('Run the tools of all my servers without asking')}
        />
        {mcp.autoApproveAll === true && (
          <Alert color="red" variant="light" p="xs">
            <Text size="xs">
              {t(
                'Any tool of your servers now runs the moment the model asks, including ones that change or delete data. A hint is shown in the toolbar of every chat while this is on.'
              )}
            </Text>
          </Alert>
        )}
      </Stack>

      <NumberInput
        maw={320}
        min={1}
        max={500}
        allowDecimal={false}
        label={t('Max tool steps per reply')}
        description={t('Stops a reply after this many rounds of tool calls.')}
        value={mcp.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS}
        onChange={(value) => {
          const n = typeof value === 'number' ? value : Number.parseInt(value, 10)
          if (!Number.isFinite(n) || n < 1) return
          setSettings((draft) => {
            draft.mcp.maxToolSteps = Math.min(500, Math.round(n))
          })
        }}
      />

      <Switch
        label={t('Descriptions of tools on request')}
        description={t(
          'For strong models. The model gets a short list of the connected tools and reads what they take when it needs them. Switching tools on and off then leaves the cache of the provider alone, and the model has less to attend to. It costs one more step at the first use. For new chats; not for models on your own computer. A chat can be changed in its settings.'
        )}
        checked={mcp.toolsOnDemand === true}
        onChange={(e) => {
          const on = e.currentTarget.checked
          setSettings((draft) => {
            draft.mcp.toolsOnDemand = on
          })
        }}
        data-testid="tools-on-demand"
      />

      <div>
        <Text size="sm" mb={6}>
          {t('Always allowed tools')}
        </Text>
        {allowed.length === 0 ? (
          <Text size="xs" c="chatbox-tertiary">
            {t('None yet. Choose "Always allow" when a tool asks for permission.')}
          </Text>
        ) : (
          <Stack gap={8}>
            {allowed.map(([serverId, tools]) => (
              <Flex key={serverId} gap="xs" align="center" wrap="wrap">
                <Text size="xs" c="chatbox-secondary" miw={100}>
                  {serverName(serverId)}
                </Text>
                {tools.map((tool) => (
                  <Pill
                    key={tool}
                    withRemoveButton
                    onRemove={() => revokeAllowedTool(serverId, tool)}
                    removeButtonProps={{ 'aria-label': t('Revoke') ?? 'Revoke' }}
                  >
                    {tool}
                  </Pill>
                ))}
              </Flex>
            ))}
          </Stack>
        )}
      </div>
    </Stack>
  )
}
