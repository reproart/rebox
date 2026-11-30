import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Code, Stack, Text } from '@mantine/core'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { formatToolArgs, type ToolApprovalChoice } from '@/packages/mcp/approval'

interface MCPToolApprovalProps {
  serverName: string
  toolName: string
  toolTitle?: string
  args: unknown
}

const MCPToolApproval = NiceModal.create(({ serverName, toolName, toolTitle, args }: MCPToolApprovalProps) => {
  const modal = useModal()
  const { t } = useTranslation()

  const argsText = useMemo(() => formatToolArgs(args), [args])

  const choose = (choice: ToolApprovalChoice) => {
    modal.resolve(choice)
    void modal.hide()
  }

  return (
    <AdaptiveModal
      opened={modal.visible}
      onClose={() => choose('deny')}
      centered
      size="lg"
      title={t('Allow tool call?')}
    >
      <Stack gap="sm">
        <Text size="sm">
          {t('{{server}} wants to run', { server: serverName })}{' '}
          <Text span fw={600}>
            {toolTitle || toolName}
          </Text>
          {toolTitle && toolTitle !== toolName && (
            <Text span size="xs" c="chatbox-tertiary">
              {' '}
              ({toolName})
            </Text>
          )}
        </Text>
        {argsText && argsText !== '{}' && (
          <Code
            block
            className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap break-words text-xs"
            // code is checked character by character here: no ligatures (=> as an arrow, !== as ≢)
            style={{ fontVariantLigatures: 'none' }}
          >
            {argsText}
          </Code>
        )}
      </Stack>
      <AdaptiveModal.Actions>
        <Button variant="subtle" color="chatbox-gray" onClick={() => choose('deny')}>
          {t('Deny')}
        </Button>
        <Button variant="light" onClick={() => choose('allow-always')}>
          {t('Always allow')}
        </Button>
        <Button onClick={() => choose('allow-once')} data-autofocus>
          {t('Allow once')}
        </Button>
      </AdaptiveModal.Actions>
    </AdaptiveModal>
  )
})

export default MCPToolApproval
