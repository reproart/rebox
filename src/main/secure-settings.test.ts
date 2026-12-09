// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ENC_PREFIX, isSecretKey, mapSecrets, type SecretBox, SettingsSecrets } from './secure-settings'

/** A reversible stand-in for the system's secret storage */
function fakeBox(state: { available: boolean; failDecrypt?: boolean } = { available: true }) {
  const calls = { encrypt: 0, decrypt: 0 }
  const box: SecretBox = {
    available: () => state.available,
    encrypt: (text) => {
      calls.encrypt++
      return Buffer.from(`${calls.encrypt}:${text}`).toString('base64')
    },
    decrypt: (text) => {
      calls.decrypt++
      if (state.failDecrypt) throw new Error('keyring refused')
      return Buffer.from(text, 'base64').toString('utf8').replace(/^\d+:/, '')
    },
  }
  return { box, calls, state }
}

const settings = () => ({
  language: 'ru',
  providers: {
    openai: { apiKey: 'sk-openai', apiHost: 'https://api.openai.com', models: [{ modelId: 'gpt', maxOutput: 4096 }] },
    bedrock: { accessKey: 'AK', secretKey: 'SK', sessionToken: 'ST' },
    oauthy: { oauth: { accessToken: 'at', refreshToken: 'rt', expiresAt: 1234 }, apiKey: '' },
  },
  extension: {
    webSearch: { provider: 'tavily', tavilyApiKey: 'tv', braveApiKey: 'br', queritMaxResults: 5 },
    documentParser: { type: 'mineru', mineru: { apiToken: 'mineru-token' } },
  },
  mcp: {
    servers: [
      {
        id: '1',
        name: 'a',
        transport: {
          type: 'stdio',
          command: 'x',
          args: ['--token', 'in-args'],
          env: { GITHUB_PAT: 'ghp', MODE: 'prod' },
        },
      },
      { id: '2', name: 'b', transport: { type: 'http', url: 'https://x', headers: { 'X-Custom-Auth': 'abc' } } },
    ],
  },
  maxContextMessageCount: 20,
})

describe('which fields are secrets', () => {
  it('names the key fields, by name', () => {
    for (const name of [
      'apiKey',
      'accessKey',
      'secretKey',
      'sessionToken',
      'accessToken',
      'refreshToken',
      'apiToken',
      'tavilyApiKey',
      'braveApiKey',
      'queritApiKey',
      'password',
    ])
      expect(isSecretKey(name), name).toBe(true)
    for (const name of ['apiHost', 'maxTokens', 'tokenCountMap', 'provider', 'models', 'apiPath', 'modelId'])
      expect(isSecretKey(name), name).toBe(false)
  })

  it('covers every string field of the settings schema that looks like a secret', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../shared/types/settings.ts'), 'utf8')
    const looksSecret = [...source.matchAll(/^\s+(\w+): z\s*\.string/gm)]
      .map((m) => m[1])
      .filter((n) => /key|token|secret|password/i.test(n))
    expect(looksSecret.length).toBeGreaterThan(5) // the scan finds the fields at all
    // a new field like that must be named so that it is encrypted, or be listed here as no secret
    const notSecrets = new Set([
      // dates and storage keys of files, not secrets
      'token_refreshed_time',
      'token_next_refresh_time',
      'token_expire_time',
      'userAvatarKey',
      'defaultAssistantAvatarKey',
      'backgroundImageKey',
      // the detail of a Chatbox AI licence, a service that is gone from Rebox
      'key',
    ])
    expect(looksSecret.filter((n) => !isSecretKey(n) && !notSecrets.has(n))).toEqual([])
  })
})

describe('mapSecrets', () => {
  it('changes only the secret strings, in a copy, and leaves empty ones', () => {
    const original = settings()
    const out = mapSecrets(original, (v) => `<${v}>`)
    expect(out.providers.openai.apiKey).toBe('<sk-openai>')
    expect(out.providers.bedrock).toEqual({ accessKey: '<AK>', secretKey: '<SK>', sessionToken: '<ST>' })
    expect(out.providers.oauthy.oauth).toEqual({ accessToken: '<at>', refreshToken: '<rt>', expiresAt: 1234 })
    expect(out.providers.oauthy.apiKey).toBe('')
    expect(out.extension.webSearch).toEqual({
      provider: 'tavily',
      tavilyApiKey: '<tv>',
      braveApiKey: '<br>',
      queritMaxResults: 5,
    })
    expect(out.extension.documentParser.mineru.apiToken).toBe('<mineru-token>')
    // every value of an MCP server's env and headers, under any name; not its command or arguments
    const [stdio, http] = out.mcp.servers
    expect(stdio.transport).toMatchObject({
      command: 'x',
      args: ['--token', 'in-args'],
      env: { GITHUB_PAT: '<ghp>', MODE: '<prod>' },
    })
    expect(http.transport).toMatchObject({ url: 'https://x', headers: { 'X-Custom-Auth': '<abc>' } })
    // the rest is untouched, and the original is not changed
    expect(out.providers.openai.apiHost).toBe('https://api.openai.com')
    expect(out.providers.openai.models).toEqual(original.providers.openai.models)
    expect(original.providers.openai.apiKey).toBe('sk-openai')
  })
})

describe('SettingsSecrets', () => {
  it('encrypts every secret for the file and gives the same plain settings back', () => {
    const { box } = fakeBox()
    const secrets = new SettingsSecrets(box)
    const stored = secrets.encrypt(settings())
    expect(JSON.stringify(stored)).not.toMatch(/sk-openai|"AK"|"SK"|"tv"|ghp|mineru-token|"abc"|"at"|"rt"/)
    expect(stored.providers.openai.apiKey.startsWith(ENC_PREFIX)).toBe(true)
    expect(stored.language).toBe('ru')
    expect(secrets.decrypt(stored)).toEqual(settings())
    // also from a fresh instance: what is read comes from the file, not from this one's memory
    expect(new SettingsSecrets(box).decrypt(stored)).toEqual(settings())
  })

  it('reads plain text from before as it is, and encrypts it when the settings are next written', () => {
    const { box } = fakeBox()
    const secrets = new SettingsSecrets(box)
    expect(secrets.decrypt(settings())).toEqual(settings())
    expect(secrets.encrypt(settings()).providers.openai.apiKey.startsWith(ENC_PREFIX)).toBe(true)
  })

  it('does not encrypt an unchanged secret again: the file stays the same between writes', () => {
    const { box, calls } = fakeBox()
    const secrets = new SettingsSecrets(box)
    const first = secrets.encrypt(settings())
    const before = calls.encrypt
    expect(secrets.encrypt(settings())).toEqual(first)
    expect(calls.encrypt).toBe(before)
    // and reading what it wrote does not ask the system either
    secrets.decrypt(first)
    expect(calls.decrypt).toBe(0)
  })

  it('does nothing where there is no secret storage (nor before the app is ready)', () => {
    const { box, state } = fakeBox({ available: false })
    const secrets = new SettingsSecrets(box)
    expect(secrets.encrypted()).toBe(false)
    expect(secrets.encrypt(settings())).toEqual(settings())
    // what was encrypted earlier is left as it is, and is not lost by a write made meanwhile
    state.available = true
    const stored = secrets.encrypt(settings())
    state.available = false
    expect(secrets.decrypt(stored)).toEqual(stored)
    expect(secrets.encrypt(stored)).toEqual(stored)
  })

  it('leaves a value it cannot decrypt, so that saving never destroys it, and reports it once', () => {
    const { box, state } = fakeBox()
    const log = vi.fn()
    const stored = new SettingsSecrets(box).encrypt(settings())
    state.failDecrypt = true
    const secrets = new SettingsSecrets(box, log)
    const read = secrets.decrypt(stored)
    expect(read.providers.openai.apiKey).toBe(stored.providers.openai.apiKey)
    secrets.decrypt(stored)
    // each undecryptable value is reported once, however often the settings are read
    const distinct = new Set(JSON.stringify(stored).match(/rebox-enc:v1:[A-Za-z0-9+/=]+/g)).size
    expect(distinct).toBeGreaterThan(0)
    expect(log).toHaveBeenCalledTimes(distinct)
    // written back (the window saves what it read), the ciphertext is kept as it was
    expect(secrets.encrypt(read)).toEqual(stored)
  })
})
