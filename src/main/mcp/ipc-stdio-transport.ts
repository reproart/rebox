// 和 renderer/packages/mcp/ipc-stdio-transport.ts 配套的main进程ipc handler

import os from 'node:os'
import path from 'node:path'
import { StdioClientTransport, type StdioServerParameters } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import chardet from 'chardet'
import { ipcMain } from 'electron'
import iconv from 'iconv-lite'
import { isEmpty } from 'lodash'
import { v4 as uuidv4 } from 'uuid'
import { FILES_SERVER_COMMAND, parseFilesServerArgs } from '../../shared/mcp-files'
import { DOCS_SERVER_COMMAND } from '../../shared/mcp-docs'
import { SHELL_SERVER_COMMAND } from '../../shared/mcp-shell'
import { getSettings } from '../store-node'
import { getLogger } from '../util'
import { getFilesUndo } from './files-ipc'
import { createDocsServer } from './docs-server'
import { createFilesServer } from './files-server'
import { askToRun, getMcpTrust } from './mcp-trust-electron'
import { shellEnv } from './shell-env'
import { createShellServer } from './shell-server'

export async function enhanceEnv(configEnv?: Record<string, string>) {
  let env = await shellEnv().catch((err) => {
    logger.error('shell-env', err)
    return {}
  })
  if (configEnv) {
    env = { ...env, ...configEnv }
  }
  return isEmpty(env) ? undefined : env
}

const logger = getLogger('mcp:stdio-transport')

/** Method and id only: message bodies carry tool arguments and results (file contents, etc.) */
function describeMessage(message: JSONRPCMessage): string {
  const m = message as { method?: string; id?: string | number; error?: unknown }
  if (m.method) return `${m.method}${m.id !== undefined ? ` #${m.id}` : ''}`
  return `${m.error ? 'error' : 'result'} #${m.id}`
}

const transportMap = new Map<string, Transport>()

function getTransport(transportId: string) {
  const transport = transportMap.get(transportId)
  if (!transport) {
    throw new Error(`Transport ${transportId} not found`)
  }
  return transport
}

ipcMain.handle('mcp:stdio-transport:create', async (event, serverParams: StdioServerParameters) => {
  // args and env values can carry tokens: the command and the env key names are enough to debug a start
  logger.info('create', serverParams.command, {
    args: serverParams.args?.length ?? 0,
    env: Object.keys(serverParams.env ?? {}),
  })

  const postMessage = (channel: string, ...args: any[]) => {
    try {
      event.sender.send(channel, ...args)
    } catch (err) {
      logger.error('postMessage error', channel, err)
    }
  }

  let transport: Transport
  let stdio: StdioClientTransport | null = null
  let stderrMessage = ''
  // Rebox: the main process, not the page, decides what may start (mcp-trust.ts)
  if (serverParams.command === FILES_SERVER_COMMAND) {
    const files = parseFilesServerArgs(serverParams.args ?? [])
    await getMcpTrust().allowFolders(files.folders)
    if (files.allowWrite) await getMcpTrust().allowWrite(files.folders)
  } else if (serverParams.command === DOCS_SERVER_COMMAND) {
    // read-only, but it reads the same folders: the user must have shared them with Rebox
    await getMcpTrust().allowFolders(serverParams.args ?? [])
  } else if (serverParams.command === SHELL_SERVER_COMMAND) {
    await getMcpTrust().allowCommand({ command: SHELL_SERVER_COMMAND })
  } else {
    await getMcpTrust().allowCommand(serverParams)
  }

  if (serverParams.command === SHELL_SERVER_COMMAND) {
    // Rebox's built-in Shell server: in this process; every run is confirmed in a native dialog
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = createShellServer({
      confirm: askToRun,
      env: async () => ({ ...process.env, ...((await enhanceEnv()) ?? {}) }),
      defaultCwd: () => {
        try {
          return getSettings().mcp?.fileAccess?.folders?.[0] || os.homedir()
        } catch {
          return os.homedir()
        }
      },
    })
    await server.connect(serverSide)
    transport = clientSide
  } else if (serverParams.command === DOCS_SERVER_COMMAND) {
    // Rebox's built-in Docs server: in this process, read-only
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await createDocsServer({
      folders: serverParams.args ?? [],
      // loaded when a search is made: the module needs the app, and the model is large
      getEncoder: async () => (await import('../local-embeddings')).getLocalEncoder(),
    }).connect(serverSide)
    transport = clientSide
  } else if (serverParams.command === FILES_SERVER_COMMAND) {
    // Rebox's built-in Files server runs in this process; the renderer talks to it like to any stdio server
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = await createFilesServer({
      ...parseFilesServerArgs(serverParams.args ?? []),
      pdfOcr: {
        getModel: async () => (await import('../knowledge-base/model-providers')).getOcrModel(),
        maxPages: 50,
      },
      undo: getFilesUndo(),
      readImage: async (file) => {
        const model = await (await import('../knowledge-base/model-providers')).getOcrModel()
        if (!model) {
          throw new Error(
            'Images are read by the OCR model, and none is set. Ask the user to pick one in Settings → Default Models → OCR.'
          )
        }
        const [{ imageForVision }, { describeImage }] = await Promise.all([
          import('./image-input'),
          import('../pdf/ocr'),
        ])
        const { dataUrl, mediaType } = await imageForVision(file)
        return (
          (await describeImage(model, path.basename(file), dataUrl, mediaType)) ||
          '(the model found nothing in the image)'
        )
      },
    })
    await server.connect(serverSide)
    transport = clientSide
  } else {
    const env = await enhanceEnv(serverParams.env)
    stdio = new StdioClientTransport({
      command: serverParams.command,
      args: serverParams.args,
      env,
      stderr: 'pipe',
    })
    stdio.stderr?.addListener('data', (data: Buffer) => {
      const encoding = chardet.detect(new Uint8Array(data))
      const text = iconv.decode(data, encoding || 'utf-8')
      logger.debug('mcp stderr', text)
      stderrMessage += text
    })
    transport = stdio
  }

  const transportId = uuidv4()
  transport.onclose = () => {
    logger.info('onclose', transportId)
    stdio?.stderr?.removeAllListeners()
    postMessage(`mcp:stdio-transport:${transportId}:onclose`, stderrMessage)
    transportMap.delete(transportId)
  }
  transport.onerror = (error) => {
    logger.error('onerror', transportId, error)
    postMessage(`mcp:stdio-transport:${transportId}:onerror`, error)
  }
  transport.onmessage = (message) => {
    logger.debug('onmessage', transportId, describeMessage(message))
    postMessage(`mcp:stdio-transport:${transportId}:onmessage`, message)
  }
  transportMap.set(transportId, transport)
  return transportId
})

ipcMain.handle('mcp:stdio-transport:start', async (_event, transportId: string) => {
  logger.info('start', transportId)
  const transport = getTransport(transportId)
  await transport.start()
})

ipcMain.handle('mcp:stdio-transport:send', async (_event, transportId: string, message: JSONRPCMessage) => {
  logger.debug('send', transportId, describeMessage(message))
  const transport = getTransport(transportId)
  await transport.send(message)
})

ipcMain.handle('mcp:stdio-transport:close', async (_event, transportId: string) => {
  logger.info('close', transportId)
  const transport = getTransport(transportId)
  await transport.close()
  transportMap.delete(transportId)
})

export function closeAllTransports() {
  for (const [id, transport] of transportMap.entries()) {
    transport.close().catch((err) => {
      logger.error('close stdio transport', id, err)
    })
  }
}
