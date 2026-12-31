import { cloneDeep } from 'lodash'
import { useCallback, useEffect, useState } from 'react'
import { BUILTIN_MCP_SERVERS, getBuiltinServerConfig } from '@/packages/mcp/builtin'
import { mcpController } from '@/packages/mcp/controller'
import { addSharedFolder, setFoldersOn } from '@/packages/mcp/files'
import type { MCPServerConfig, MCPServerStatus } from '@/packages/mcp/types'
import { settingsStore, useSettingsStore } from '@/stores/settingsStore'
import { trackEvent } from '@/utils/track'
import { CORE_SERVER_ID } from '../../shared/artifacts'
import { DOCS_SERVER_ID } from '../../shared/mcp-docs'
import { FILES_SERVER_ID } from '../../shared/mcp-files'

export function useMCPServerStatus(id: string) {
  const [status, setStatus] = useState<MCPServerStatus | null>(null)
  useEffect(() => {
    // Core has no process: it is there as long as it is on
    if (id === CORE_SERVER_ID) {
      setStatus({ state: 'running' })
      return
    }
    return mcpController.subscribeToServerStatus(id, setStatus)
  }, [id])
  return status
}

export function useToggleMCPServer() {
  const setSettings = useSettingsStore((state) => state.setSettings)
  const toggle = useCallback(
    (id: string, enabled: boolean) => {
      let effect = null as { action: 'start'; config: MCPServerConfig } | { action: 'stop'; id: string } | null
      const isBuiltin = BUILTIN_MCP_SERVERS.some((s) => s.id === id)
      // Files without a shared folder has nothing to offer: ask for one first (it turns Files on)
      if (id === FILES_SERVER_ID && enabled && !settingsStore.getState().mcp.fileAccess?.folders.length) {
        void addSharedFolder()
        return
      }
      if (id === FILES_SERVER_ID) {
        setFoldersOn(enabled)
        trackEvent('toggle_mcp_server', { id, enabled })
        return
      }
      // Docs reads the Files folders too: choose one first, then turn Docs on
      if (id === DOCS_SERVER_ID && enabled && !settingsStore.getState().mcp.fileAccess?.folders.length) {
        void addSharedFolder().then((added) => {
          if (added) toggle(id, true)
        })
        return
      }
      if (isBuiltin) {
        setSettings((draft) => {
          const enabledBuiltinServers = draft.mcp.enabledBuiltinServers
          if (enabled) {
            if (!enabledBuiltinServers.includes(id)) {
              enabledBuiltinServers.push(id)
            }
            const config = getBuiltinServerConfig(id, draft.mcp)
            if (config) {
              effect = { action: 'start', config }
            }
          } else {
            const index = enabledBuiltinServers.indexOf(id)
            if (index !== -1) {
              enabledBuiltinServers.splice(index, 1)
            }
            effect = { action: 'stop', id }
          }
        })
      } else {
        setSettings((draft) => {
          draft.mcp.servers.forEach((s) => {
            if (s.id === id) {
              s.enabled = enabled
              if (enabled) {
                effect = { action: 'start', config: cloneDeep(s) }
              } else {
                effect = { action: 'stop', id }
              }
            }
          })
        })
      }
      if (effect?.action === 'start') {
        mcpController.startServer(effect.config)
      } else if (effect?.action === 'stop') {
        mcpController.stopServer(effect.id)
      }
      trackEvent('toggle_mcp_server', { id, enabled })
    },
    [setSettings]
  )
  return toggle
}
