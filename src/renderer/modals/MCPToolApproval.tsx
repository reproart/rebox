import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Code, Loader, Stack, Text } from '@mantine/core'
import { FILES_DIFF_TOOLS, FILES_SERVER_ID, type FilesChangePreview } from '@shared/mcp-files'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { FileDiff } from '@/components/FileDiff'
import { formatToolArgs, type ToolApprovalChoice } from '@/packages/mcp/approval'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'

/** For the Files server's write tools: what the file looks like now and after the call */
function useChangePreview(serverId: string | undefined, toolName: string, args: unknown) {
  const wanted = serverId === FILES_SERVER_ID && FILES_DIFF_TOOLS.has(toolName) && !!platform.filesPreviewChange
  const [preview, setPreview] = useState<FilesChangePreview | null>(null)
  const [loading, setLoading] = useState(wanted)
  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    const folders = settingsStore.getState().mcp.fileAccess?.folders ?? []
    platform
      .filesPreviewChange?.(folders, toolName, args)
      .then((result) => {
        if (!cancelled) setPreview(result)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [wanted, toolName, args])
  return { preview, loading }
}

interface MCPToolApprovalProps {
  serverId?: string
  serverName: string
  toolName: string
  toolTitle?: string
  args: unknown
  noAlways?: boolean
  /** the server is the user's own: one answer can cover all its tools */
  canTrustServer?: boolean
}

const MCPToolApproval = NiceModal.create(
  ({ serverId, serverName, toolName, toolTitle, args, noAlways, canTrustServer }: MCPToolApprovalProps) => {
    const modal = useModal()
    const { t } = useTranslation()

    const argsText = useMemo(() => formatToolArgs(args), [args])
    const { preview, loading } = useChangePreview(serverId, toolName, args)
    const diff = preview && !('error' in preview) ? preview : null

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
          {loading && <Loader size="xs" />}
          {diff && (
            <>
              <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
                {diff.file}
              </Text>
              <FileDiff before={diff.before} after={diff.after} />
            </>
          )}
          {preview && 'error' in preview && (
            <Text size="sm" c="chatbox-warning">
              {t('No preview of the change:')} {preview.error}
            </Text>
          )}
          {!diff && !loading && argsText && argsText !== '{}' && (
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
          {!noAlways && canTrustServer && (
            <Button variant="subtle" onClick={() => choose('allow-server')} data-testid="allow-server">
              {t('Allow all tools of this server')}
            </Button>
          )}
          {!noAlways && (
            <Button variant="light" onClick={() => choose('allow-always')}>
              {t('Always allow')}
            </Button>
          )}
          <Button onClick={() => choose('allow-once')} data-autofocus>
            {t('Allow once')}
          </Button>
        </AdaptiveModal.Actions>
      </AdaptiveModal>
    )
  }
)

export default MCPToolApproval
