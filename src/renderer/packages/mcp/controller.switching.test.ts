import { beforeEach, describe, expect, it, vi } from 'vitest'

// each server starts and closes only when the test lets it
const h = vi.hoisted(() => ({
  log: [] as string[],
  starts: [] as { args: string; go: (error?: Error) => void }[],
  closes: [] as (() => void)[],
  slowClose: false,
}))
vi.mock('./ipc-stdio-transport', () => ({
  IPCStdioTransport: { create: async (c: { args: string[] }) => ({ args: c.args.join(), close: async () => {} }) },
}))
vi.mock('./approval', () => ({ requestToolApproval: vi.fn(), toolDeniedResult: vi.fn() }))
vi.mock('@ai-sdk/mcp', () => ({
  experimental_createMCPClient: ({ transport }: { transport: { args: string } }) =>
    new Promise((resolve, reject) => {
      h.log.push(`start ${transport.args}`)
      h.starts.push({
        args: transport.args,
        go: (error) =>
          error
            ? reject(error)
            : resolve({
                tools: async () => ({ [`read_${transport.args}`]: {} }),
                close: () => {
                  h.log.push(`close ${transport.args}`)
                  return h.slowClose ? new Promise<void>((done) => h.closes.push(done)) : Promise.resolve()
                },
              }),
      })
    }),
}))

import { mcpController } from './controller'

const files = (...folders: string[]) => ({
  id: 'files',
  name: 'Files',
  enabled: true,
  transport: { type: 'stdio' as const, command: 'x', args: folders },
})
const tools = () => Object.keys(mcpController.getAvailableTools())
const tick = () => new Promise((r) => setTimeout(r, 5))
const letStart = async (error?: Error) => {
  await tick()
  h.starts.shift()?.go(error)
  await tick()
}

beforeEach(async () => {
  h.slowClose = false
  for (const close of h.closes.splice(0)) close()
  const stopped = mcpController.stopServer('files')
  for (const s of h.starts.splice(0)) s.go()
  await stopped
  h.log = []
})

describe('switching a server', () => {
  it('off while it is being restarted leaves it off', async () => {
    void mcpController.updateServer(files('a', 'b'))
    await letStart()
    expect(tools()).toEqual(['mcp__files__read_a,b'])
    h.slowClose = true
    // one folder is taken off, and before the old process is gone the other one too
    void mcpController.updateServer(files('b'))
    expect(tools()).toEqual([])
    await tick()
    const off = mcpController.stopServer('files')
    for (const close of h.closes.splice(0)) close()
    await off
    // what a restart that had begun would still do
    await letStart()
    expect(h.log).toEqual(['start a,b', 'close a,b'])
    expect(tools()).toEqual([])
    expect(mcpController.getServer('files')).toBeUndefined()
  })

  it('off while it starts closes it as soon as it is there', async () => {
    void mcpController.startServer(files('a'))
    await tick()
    const off = mcpController.stopServer('files')
    await letStart()
    await off
    expect(h.log).toEqual(['start a', 'close a'])
    expect(tools()).toEqual([])
  })

  it('off and on again starts what was asked for last, once', async () => {
    void mcpController.updateServer(files('a'))
    await letStart()
    void mcpController.stopServer('files')
    void mcpController.updateServer(files('a', 'b'))
    void mcpController.updateServer(files('b'))
    await letStart()
    expect(h.log).toEqual(['start a', 'close a', 'start b'])
    expect(tools()).toEqual(['mcp__files__read_b'])
    // the same settings again: nothing to do
    await mcpController.updateServer(files('b'))
    expect(h.log).toHaveLength(3)
  })

  it('that failed to start tells why, and is tried again when asked', async () => {
    const seen: (string | undefined)[] = []
    const leave = mcpController.subscribeToServerStatus('files', (s) => seen.push(s.error))
    void mcpController.updateServer(files('a'))
    await letStart(new Error('did not allow'))
    expect(seen.at(-1)).toBe('did not allow')
    void mcpController.updateServer(files('a'))
    await letStart()
    expect(tools()).toEqual(['mcp__files__read_a'])
    leave()
  })
})
