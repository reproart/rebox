import { experimental_createMCPClient as createMCPClient } from '@ai-sdk/mcp'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FILES_UNDO_META_KEY } from '@shared/mcp-files'
import { hasMedia, mediaModelOutputSync } from '@shared/tool-media'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { ToolSet } from 'ai'
import Emittery from 'emittery'
import { isEqual } from 'lodash'
import { SHELL_SERVER_ID } from '../../../shared/mcp-shell'
import { requestToolApproval, toolDeniedResult } from './approval'
import { IPCStdioTransport } from './ipc-stdio-transport'
import type { MCPServerConfig, MCPServerStatus } from './types'

type TransportConfig = MCPServerConfig['transport']
type MCPClient = Awaited<ReturnType<typeof createMCPClient>>

async function createClient(transportConfig: TransportConfig, name = 'chatbox-mcp-client'): Promise<MCPClient> {
  if (transportConfig.type === 'stdio') {
    const transport = await IPCStdioTransport.create(transportConfig)
    let errorMessage = ''
    try {
      return await createMCPClient({
        name,
        transport,
        onUncaughtError(error: unknown) {
          console.error('mcp:client:onUncaughtError', error)
          errorMessage += (error as Error).message
        },
      })
    } catch (err) {
      transport.close().catch(console.error)
      let message = (err as Error).message
      if (errorMessage && !message.includes(errorMessage)) {
        message += `\n${errorMessage}`
      }
      throw new Error(message, { cause: err })
    }
  }
  if (transportConfig.type === 'http') {
    try {
      const transport = new StreamableHTTPClientTransport(new URL(transportConfig.url), {
        requestInit: { headers: transportConfig.headers },
      })
      return await createMCPClient({
        name,
        transport,
        onUncaughtError(error: unknown) {
          console.error('mcp:client:onUncaughtError', error)
        },
      })
    } catch (err) {
      console.error('Streamable HTTP connection failed', err)
      return await createMCPClient({
        name,
        transport: {
          type: 'sse',
          url: transportConfig.url,
          headers: transportConfig.headers,
        },
        onUncaughtError(error: unknown) {
          console.error('mcp:client:onUncaughtError', error)
        },
      })
    }
  }
  throw new Error('Unknown transport type')
}

export class MCPServer extends Emittery<{ status: MCPServerStatus }> {
  private _status: MCPServerStatus = { state: 'idle' }
  private client?: MCPClient
  private tools?: ToolSet
  /** Tools the server annotates with readOnlyHint (MCP tool annotations) */
  readOnlyTools = new Set<string>()

  constructor(private readonly transportConfig: TransportConfig) {
    super()
  }

  get status() {
    return this._status
  }

  set status(status: MCPServerStatus) {
    this._status = status
    this.emit('status', status)
  }

  async start() {
    if (this.status.state !== 'idle') {
      return
    }
    this.status = { state: 'starting' }
    try {
      this.client = await createClient(this.transportConfig)
      this.tools = await this.client.tools()
      this.readOnlyTools = await loadReadOnlyTools(this.client)
    } catch (err) {
      console.error('mcp:client:start', err)
      this.status = { state: 'idle', error: (err as Error).message }
      return
    }
    this.status = { state: 'running' }
  }

  async stop() {
    if (this.status.state !== 'running') {
      return
    }
    this.status = { state: 'stopping' }
    await this.client?.close()
    this.tools = undefined
    this.readOnlyTools = new Set()
    this.status = { state: 'idle' }
  }

  getAvailableTools(): ToolSet {
    if (!this.client || this.status.state !== 'running') {
      return {}
    }
    return this.tools || {}
  }
}

// 根据用户配置管理MCP服务器的实际运行
export const mcpController = {
  servers: new Map<string, { instance: MCPServer; config: MCPServerConfig }>(),
  _statusSubscribers: new Map<string, Set<(status: MCPServerStatus) => void>>(),

  bootstrap(serverConfigs: MCPServerConfig[]) {
    for (const serverConfig of serverConfigs) {
      if (serverConfig.enabled) {
        void this.startServer(serverConfig)
      }
    }
  },

  /** What is asked for, by server; null: off */
  _wanted: new Map<string, MCPServerConfig | null>(),
  /** What really runs, also while it is being stopped and is not in `servers` any more */
  _running: new Map<string, { instance: MCPServer; config: MCPServerConfig }>(),
  _settling: new Map<string, Promise<void>>(),

  startServer(serverConfig: MCPServerConfig): Promise<void> {
    return serverConfig.enabled ? this.updateServer(serverConfig) : Promise.resolve()
  },

  stopServer(id: string): Promise<void> {
    // its tools are gone at once, whatever the process still does
    this.servers.delete(id)
    this._wanted.set(id, null)
    return this._settle(id)
  },

  updateServer(serverConfig: MCPServerConfig): Promise<void> {
    const { id } = serverConfig
    if (!serverConfig.enabled) return this.stopServer(id)
    const server = this.servers.get(id)
    // the tools of the old settings (a folder that was taken off) are not offered while it starts anew
    if (server && !isEqual(server.config.transport, serverConfig.transport)) this.servers.delete(id)
    this._wanted.set(id, serverConfig)
    return this._settle(id)
  },

  /**
   * Brings a server to what was asked for last. Starting and stopping take time (a process, a question of the system),
   * and the user may have changed their mind meanwhile: one step at a time, or a server that was switched off would be
   * started by a restart that had begun before.
   */
  _settle(id: string): Promise<void> {
    const busy = this._settling.get(id)
    if (busy) return busy
    const work = async () => {
      let done: MCPServerConfig | null | undefined
      while (this._wanted.get(id) !== done) {
        const want = this._wanted.get(id) ?? null
        done = want
        const running = this._running.get(id)
        if (want && running?.instance.status.state === 'running' && isEqual(running.config.transport, want.transport)) {
          running.config = want
          this.servers.set(id, running)
          continue
        }
        if (running) {
          this.servers.delete(id)
          await running.instance.stop().catch((err) => console.error('mcp:client:stop', err))
          running.instance.clearListeners()
          this._running.delete(id)
        }
        // changed while it was stopping
        if (!want || this._wanted.get(id) !== want) continue
        const next = { instance: new MCPServer(want.transport), config: want }
        this._running.set(id, next)
        this.servers.set(id, next)
        // 如果有订阅者，重新连接他们
        for (const subscriber of this._statusSubscribers.get(id) ?? []) next.instance.on('status', subscriber)
        await next.instance.start()
      }
    }
    const promise = work().finally(() => this._settling.delete(id))
    this._settling.set(id, promise)
    return promise
  },

  getServer(id: string): MCPServer | undefined {
    const server = this.servers.get(id)
    return server?.instance
  },

  subscribeToServerStatus(id: string, callback: (status: MCPServerStatus) => void) {
    let subscribers = this._statusSubscribers.get(id)
    if (!subscribers) {
      subscribers = new Set()
      this._statusSubscribers.set(id, subscribers)
    }
    subscribers.add(callback)

    const server = this.getServer(id)
    if (server) {
      server.on('status', callback)
      callback(server.status)
    }

    return () => {
      server?.off('status', callback)
      subscribers.delete(callback)
    }
  },

  /** Names (as in getAvailableTools) of the tools their servers declare read-only */
  getReadOnlyToolNames(onlyServers?: string[]): Set<string> {
    const names = new Set<string>()
    for (const { instance, config } of this.servers.values()) {
      if (onlyServers && !onlyServers.includes(config.id)) continue
      for (const toolName of Object.keys(instance.getAvailableTools())) {
        if (instance.readOnlyTools.has(toolName)) names.add(normalizeToolName(config.name, toolName))
      }
    }
    return names
  },

  /** `onlyServers`: the servers (by id) a chat is limited to (a copilot's profile); a server that is off stays off */
  getAvailableTools(onlyServers?: string[], options?: { media?: 'media' | 'note' }): ToolSet {
    const media = options?.media ?? 'note'
    const toolSet: ToolSet = {}
    for (const { instance, config } of this.servers.values()) {
      if (onlyServers && !onlyServers.includes(config.id)) continue
      const mcpTools = instance.getAvailableTools()
      for (const [toolName, tool] of Object.entries(mcpTools)) {
        const rawExecute = tool.execute?.bind(tool)
        const original = tool.toModelOutput
        toolSet[normalizeToolName(config.name, toolName)] = {
          ...tool,
          // a picture or a sound in the result is never sent as base64 text: a note, or (where the provider takes
          // pictures in a tool result and the model sees them) the picture itself
          toModelOutput: (opts: { toolCallId: string; input: unknown; output: unknown }) =>
            hasMedia(opts.output)
              ? mediaModelOutputSync(opts.output, media)
              : original
                ? original(opts as never)
                : { type: 'json' as const, value: opts.output as never },
          execute: async (args, options) => {
            // Rebox: the Shell server asks before every run in a native dialog of the main process
            if (config.id === SHELL_SERVER_ID) {
              try {
                return await rawExecute?.(args, options)
              } catch (err) {
                return failedResult(err)
              }
            }
            const decision = await requestToolApproval({
              serverId: config.id,
              serverName: config.name,
              toolName,
              toolTitle: tool.title,
              args,
              readOnly: instance.readOnlyTools.has(toolName),
              abortSignal: options?.abortSignal,
            })
            if (decision === 'deny') {
              return toolDeniedResult()
            }
            try {
              return moveUndoToUi(await rawExecute?.(args, options))
            } catch (err) {
              // 返回而非抛出，否则会导致流程中断
              return failedResult(err)
            }
          },
        }
      }
    }
    return toolSet
  },
}

/** An error as a result of the tool: an Error itself goes to the model, and into the chat, as an empty object */
export function failedResult(err: unknown) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }],
  }
}

/**
 * MCP tool annotations aren't exposed by the AI SDK's tools(); read them via listTools().
 * listTools() isn't part of the public client type, so this is best-effort.
 */
async function loadReadOnlyTools(client: MCPClient): Promise<Set<string>> {
  try {
    const listTools = (client as unknown as { listTools?: () => Promise<{ tools: McpToolInfo[] }> }).listTools
    if (typeof listTools !== 'function') return new Set()
    const { tools } = await listTools.call(client)
    return new Set(tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name))
  } catch (err) {
    console.warn('mcp:client:listTools annotations unavailable', err)
    return new Set()
  }
}

type McpToolInfo = { name: string; annotations?: { readOnlyHint?: boolean } }

const SERVER_NAME_REGEX = /^[A-Za-z0-9_-]+$/

function normalizeToolName(serverName: string, toolName: string) {
  serverName = serverName.replace(/\s+/g, '_')
  if (SERVER_NAME_REGEX.test(serverName)) {
    return `mcp__${serverName.toLowerCase()}__${toolName}`
  }
  return `mcp__${toolName}`
}

/**
 * The Files server puts what a change needs to be reverted in the result's _meta; it moves under
 * TOOL_RESULT_UI_KEY, which the tool card reads and the model never gets.
 */
export function moveUndoToUi(result: unknown): unknown {
  const meta = (result as { _meta?: Record<string, unknown> } | null)?._meta
  if (!meta || !(FILES_UNDO_META_KEY in meta)) return result
  const { [FILES_UNDO_META_KEY]: undo, ...restMeta } = meta
  const { _meta, ...rest } = result as Record<string, unknown>
  return {
    ...rest,
    ...(Object.keys(restMeta).length ? { _meta: restMeta } : {}),
    [TOOL_RESULT_UI_KEY]: { undo },
  }
}
