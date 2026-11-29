import type { MCPServerConfig } from './types'
import i18n from '@/i18n'

export interface BuildinMCPServerConfig {
  id: string
  name: string
  description: string
  url: string
}

// Rebox: upstream built-ins were proxied through mcp.chatboxai.app (with the license key in a header).
// Only servers with their own public endpoints are kept; add others as custom MCP servers.
export const BUILTIN_MCP_SERVERS: BuildinMCPServerConfig[] = [
  {
    id: 'context7',
    name: 'Context7',
    description: i18n.t('Retrieves up-to-date documentation and code examples for any library.'),
    url: 'https://mcp.context7.com/mcp',
  },
]

export function getBuiltinServerConfig(id: string, licenseKey?: string): MCPServerConfig | null {
  const config = BUILTIN_MCP_SERVERS.find((s) => s.id === id)
  if (!config) {
    return null
  }
  void licenseKey
  return {
    id,
    name: config.name,
    enabled: true,
    transport: {
      type: 'http',
      url: config.url,
    },
  }
}
