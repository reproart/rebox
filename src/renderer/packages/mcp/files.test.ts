import type { Settings } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ state: {} as { mcp: Settings['mcp'] }, running: {} as Record<string, string> }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: {
    getState: () => ({ ...h.state, setSettings: (edit: (draft: typeof h.state) => void) => edit(h.state) }),
  },
}))
vi.mock('./controller', () => ({
  mcpController: {
    updateServer: async (c: { id: string; transport: { args: string[] } }) => {
      h.running[c.id] = c.transport.args.join(' ')
    },
    stopServer: async (id: string) => {
      delete h.running[id]
    },
  },
}))

import { removeSharedFolder, setFoldersOn, shareFolder } from './files'

const on = () => [...h.state.mcp.enabledBuiltinServers].sort()
const running = () => Object.keys(h.running).sort()

beforeEach(() => {
  h.running = { files: '/a /b', docs: '/a /b' }
  h.state = {
    mcp: {
      servers: [],
      enabledBuiltinServers: ['core', 'files', 'docs'],
      fileAccess: { folders: ['/a', '/b'], allowWrite: false },
    },
  }
})

describe('the shared folders', () => {
  it('go off with one switch: no server that reads them runs on; they come back as they were', () => {
    setFoldersOn(false)
    expect(on()).toEqual(['core'])
    expect(running()).toEqual([])
    expect(h.state.mcp.fileAccess?.folders).toEqual(['/a', '/b'])
    setFoldersOn(true)
    expect(on()).toEqual(['core', 'docs', 'files'])
    expect(running()).toEqual(['docs', 'files'])
  })

  it('taken off one by one end the same', () => {
    removeSharedFolder('/a')
    expect(h.running.docs).toBe('/b')
    removeSharedFolder('/b')
    expect(on()).toEqual(['core'])
    expect(running()).toEqual([])
    shareFolder('/b')
    expect(running()).toEqual(['docs', 'files'])
    expect(h.state.mcp.recentFolders).toEqual(['/a'])
  })

  it('do not turn on Docs that was off', () => {
    h.state.mcp.enabledBuiltinServers = ['files']
    delete h.running.docs
    setFoldersOn(false)
    setFoldersOn(true)
    expect(on()).toEqual(['files'])
    expect(running()).toEqual(['files'])
  })
})
