// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const home = vi.hoisted(() => ({ dir: '', ready: true, backend: 'gnome_libsecret' }))

vi.mock('electron', () => {
  const noop = () => undefined
  return {
    app: {
      getPath: () => home.dir,
      getName: () => 'Rebox',
      getVersion: () => '0.0.0',
      isReady: () => home.ready,
      isPackaged: false,
      on: noop,
    },
    powerMonitor: { on: noop },
    ipcMain: { handle: noop, on: noop },
    shell: {},
    safeStorage: {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => home.backend,
      encryptString: (text: string) => Buffer.from(`enc|${text}`),
      decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc\|/, ''),
    },
  }
})

home.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebox-store-secrets-'))
// outside Electron, electron-store keeps its file in the user's config folder: put that in the temp folder too
process.env.XDG_CONFIG_HOME = home.dir
process.env.APPDATA = home.dir
const { store, settingsSecrets } = await import('./store-node')

const configFile = () => (store as unknown as { path: string }).path
const onDisk = () => fs.readFileSync(configFile(), 'utf8')

describe('the settings store with secrets', () => {
  it('writes provider keys encrypted to config.json and reads them back in the clear', () => {
    store.set('settings', {
      providers: { openai: { apiKey: 'sk-live-123', apiHost: 'https://api.openai.com' } },
      extension: { webSearch: { tavilyApiKey: 'tvly-abc' } },
      mcp: { servers: [{ id: '1', transport: { type: 'stdio', command: 'x', args: [], env: { PAT: 'ghp_x' } } }] },
    } as never)

    const raw = onDisk()
    expect(raw).not.toMatch(/sk-live-123|tvly-abc|ghp_x/)
    expect(raw).toContain('rebox-enc:v1:')
    expect(raw).toContain('https://api.openai.com') // the rest is as it was

    const settings = store.get('settings') as never as {
      providers: { openai: { apiKey: string } }
      extension: { webSearch: { tavilyApiKey: string } }
    }
    expect(settings.providers.openai.apiKey).toBe('sk-live-123')
    expect(settings.extension.webSearch.tavilyApiKey).toBe('tvly-abc')
    expect(settingsSecrets.encrypted()).toBe(true)
  })

  it('an unrelated write keeps the encrypted keys (the store rewrites the whole file)', () => {
    const before = onDisk()
    store.set('lastShownAboutDialogVersion', '1.2.3')
    const after = JSON.parse(onDisk())
    expect(after.lastShownAboutDialogVersion).toBe('1.2.3')
    expect(JSON.stringify(after.settings)).toBe(JSON.stringify(JSON.parse(before).settings)) // same ciphertext
    expect(
      (store.get('settings') as never as { providers: { openai: { apiKey: string } } }).providers.openai.apiKey
    ).toBe('sk-live-123')
  })

  it('plain text from an older version is read as it is, and encrypted by the next write', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ settings: { providers: { claude: { apiKey: 'sk-ant-old' } } } }))
    expect(
      (store.get('settings') as never as { providers: { claude: { apiKey: string } } }).providers.claude.apiKey
    ).toBe('sk-ant-old')
    store.set('lastShownAboutDialogVersion', '2.0.0')
    expect(onDisk()).not.toContain('sk-ant-old')
    expect(
      (store.get('settings') as never as { providers: { claude: { apiKey: string } } }).providers.claude.apiKey
    ).toBe('sk-ant-old')
  })

  it('writes plain text where Electron only has its plain-text fallback (Linux without a keyring)', () => {
    home.backend = 'basic_text'
    expect(settingsSecrets.encrypted()).toBe(false)
    store.set('settings', { providers: { openai: { apiKey: 'sk-plain-456' } } } as never)
    expect(onDisk()).toContain('sk-plain-456')
    home.backend = 'gnome_libsecret'
  })

  it('does not touch secrets before the app is ready', () => {
    store.set('settings', { providers: { openai: { apiKey: 'sk-before-ready' } } } as never)
    expect(onDisk()).not.toContain('sk-before-ready')
    const encrypted = JSON.parse(onDisk()).settings.providers.openai.apiKey as string
    home.ready = false
    // a write made now (the store rewrites everything) neither decrypts nor loses the ciphertext
    store.set('lastShownAboutDialogVersion', '3.0.0')
    expect(JSON.parse(onDisk()).settings.providers.openai.apiKey).toBe(encrypted)
    expect(
      (store.get('settings') as never as { providers: { openai: { apiKey: string } } }).providers.openai.apiKey
    ).toBe(encrypted)
    home.ready = true
    expect(
      (store.get('settings') as never as { providers: { openai: { apiKey: string } } }).providers.openai.apiKey
    ).toBe('sk-before-ready')
  })
})
