import { CORE_SERVER_ID } from '@shared/artifacts'
import type { Settings } from '@shared/types'
import i18n from '@/i18n'
import platform from '@/platform'
import { DOCS_SERVER_COMMAND, DOCS_SERVER_ID } from '../../../shared/mcp-docs'
import { FILES_SERVER_COMMAND, FILES_SERVER_ID, filesServerArgs } from '../../../shared/mcp-files'
import { SHELL_SERVER_COMMAND, SHELL_SERVER_ID } from '../../../shared/mcp-shell'
import type { MCPServerConfig } from './types'

export interface BuildinMCPServerConfig {
  id: string
  /** part of the names of its tools (`mcp__files__read_file`): the model, permissions and old chats know it, never change it */
  name: string
  /**
   * What the screen shows: the name with a few words more. English in every language, like the name, and it begins
   * with the name, so that the manual, a search and people's habit still find it.
   */
  label: string
  /** in the language of the app at the moment it is read (the list is made before the language is known) */
  readonly description: string
  /** remote servers; absent for servers that run inside Rebox */
  url?: string
  /** tools that Rebox itself gives the model (no process, no connection): only switched on or off */
  internal?: boolean
}

type FileAccess = NonNullable<Settings['mcp']['fileAccess']>

export const DEFAULT_FILE_ACCESS: FileAccess = { folders: [], allowWrite: true }

// Rebox: upstream built-ins were proxied through mcp.chatboxai.app (with the license key in a header).
// Only servers with their own public endpoints are kept; add others as custom MCP servers.
// "Files" runs inside the desktop app (src/main/mcp/files-server.ts).
export const BUILTIN_MCP_SERVERS: BuildinMCPServerConfig[] = [
  {
    id: CORE_SERVER_ID,
    name: 'Core',
    label: 'Core: Rebox Features',
    get description() {
      return i18n.t(
        "Functions of Rebox itself for the model: documents (artifacts) in a panel next to the chat, the app's manual, scheduled tasks."
      )
    },
    internal: true,
  },
  ...(platform.type === 'desktop'
    ? [
        {
          id: FILES_SERVER_ID,
          name: 'Files',
          label: 'Files & Folders',
          get description() {
            return i18n.t('Files in the folders you choose.')
          },
        },
        {
          id: DOCS_SERVER_ID,
          name: 'Docs',
          label: 'Docs: Search & Read',
          get description() {
            return i18n.t(
              'Ranked search and reading by section in the notes and documentation (markdown and text files) of the folders shared with Files. Read-only.'
            )
          },
        },
        {
          id: SHELL_SERVER_ID,
          name: 'Shell',
          label: 'Shell & Python',
          get description() {
            return i18n.t(
              'Shell commands and Python on this computer, with your rights. Every run is shown to you first in a separate window.'
            )
          },
        },
      ]
    : []),
  {
    id: 'context7',
    name: 'Context7',
    label: 'Context7: Library Docs',
    get description() {
      return i18n.t('Retrieves up-to-date documentation and code examples for any library.')
    },
    url: 'https://mcp.context7.com/mcp',
  },
]

/** What the screen calls a built-in server; undefined for any other */
export function builtinServerLabel(id: string): string | undefined {
  return BUILTIN_MCP_SERVERS.find((s) => s.id === id)?.label
}

export function getBuiltinServerConfig(id: string, mcp?: Pick<Settings['mcp'], 'fileAccess'>): MCPServerConfig | null {
  const config = BUILTIN_MCP_SERVERS.find((s) => s.id === id)
  if (!config || config.internal) {
    return null
  }
  if (id === FILES_SERVER_ID) {
    const access = mcp?.fileAccess ?? DEFAULT_FILE_ACCESS
    return {
      id,
      name: config.name,
      enabled: true,
      transport: {
        type: 'stdio',
        command: FILES_SERVER_COMMAND,
        args: filesServerArgs([...access.folders], access.allowWrite),
      },
    }
  }
  if (id === DOCS_SERVER_ID) {
    return {
      id,
      name: config.name,
      enabled: true,
      transport: {
        type: 'stdio',
        command: DOCS_SERVER_COMMAND,
        args: [...(mcp?.fileAccess?.folders ?? DEFAULT_FILE_ACCESS.folders)],
      },
    }
  }
  if (id === SHELL_SERVER_ID) {
    return {
      id,
      name: config.name,
      enabled: true,
      transport: { type: 'stdio', command: SHELL_SERVER_COMMAND, args: [] },
    }
  }
  if (!config.url) {
    return null
  }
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
