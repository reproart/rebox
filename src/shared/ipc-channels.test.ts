import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_INVOKE_CHANNELS } from './ipc-channels'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : []
  })
}

const root = path.resolve(__dirname, '..')

describe('IPC channel allowlist', () => {
  it('equals the handlers registered in the main process', () => {
    const found = new Set<string>()
    for (const file of sources(path.join(root, 'main'))) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/(?:ipcMain\.(?:handle|on|once)|\bhandle)\(\s*'([^']+)'/g)) found.add(m[1])
    }
    const oauth = readFileSync(path.join(root, 'shared/oauth/types.ts'), 'utf8')
    for (const m of oauth.matchAll(/^\s+[A-Z_]+: '(oauth:[^']+)'/gm)) found.add(m[1])
    found.delete('file-path-granted') // sent with ipcRenderer.send by the preload itself
    expect([...found].sort()).toEqual([...IPC_INVOKE_CHANNELS].sort())
  })

  it('covers every channel the renderer names', () => {
    const allowed = new Set(IPC_INVOKE_CHANNELS)
    const missing: string[] = []
    for (const file of sources(path.join(root, 'renderer'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\binvoke(?:<[^>(]*>)?\(\s*'([^']+)'/g)) {
        if (!allowed.has(m[1])) missing.push(`${path.relative(root, file)}: ${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })
})
