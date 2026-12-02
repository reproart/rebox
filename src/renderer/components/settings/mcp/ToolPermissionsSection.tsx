import { Flex, NumberInput, Pill, Stack, Switch, Text } from '@mantine/core'
import { DEFAULT_MAX_TOOL_STEPS } from '@shared/types'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { isSkillScriptServer, revokeAllowedTool, SKILL_SCRIPT_SERVER_PREFIX } from '@/packages/mcp/approval'
import { BUILTIN_MCP_SERVERS } from '@/packages/mcp/builtin'
import { useMcpSettings, useSettingsStore } from '@/stores/settingsStore'

export const ToolPermissionsSection: FC = () => {
  const { t } = useTranslation()
  const mcp = useMcpSettings()
  const setSettings = useSettingsStore((state) => state.setSettings)

  const serverName = (id: string) =>
    isSkillScriptServer(id)
      ? t('Skill {{name}}', { name: id.slice(SKILL_SCRIPT_SERVER_PREFIX.length) })
      : (mcp.servers.find((s) => s.id === id)?.name ?? BUILTIN_MCP_SERVERS.find((s) => s.id === id)?.name ?? id)
  const allowed = Object.entries(mcp.allowedTools ?? {}).filter(([, tools]) => tools.length > 0)

  return (
    <Stack gap="md">
      <div>
        <Text size="sm" fw={600} mb={4}>
          {t('Tool Permissions')}
        </Text>
        <Text size="xs" c="chatbox-tertiary">
          {t(
            'Rebox asks before running MCP tools and scripts from skills, so a model cannot change files or data without your approval.'
          )}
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
