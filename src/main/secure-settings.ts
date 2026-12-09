/**
 * Provider API keys and other secrets of the settings are kept encrypted in config.json: `rebox-enc:v1:` and
 * the base64 of what the system's secret storage (Electron safeStorage: Keychain, DPAPI, libsecret/kwallet)
 * made of the text. The rest of the app, the window included, sees the plain text: the change happens at the
 * edge of the store (store-node.ts), when the `settings` value is written and read.
 *
 * Rules that keep data from being lost:
 *  - where there is no system secret storage (Linux without a keyring, or only its plain-text fallback), or the
 *    app is not ready yet, nothing is encrypted or decrypted: values pass through as they are;
 *  - a value that cannot be decrypted (the keyring changed, access was refused) is left as it is, so that
 *    saving the settings never destroys it, and it is logged;
 *  - text without the prefix is plain text from before: it is read as it is and encrypted the next time the
 *    settings are saved (there is no separate migration).
 */

export const ENC_PREFIX = 'rebox-enc:v1:'

export interface SecretBox {
  /** whether the system can encrypt now */
  available(): boolean
  encrypt(text: string): string
  /** throws when the text cannot be decrypted */
  decrypt(text: string): string
}

const EXACT = new Set([
  'apikey',
  'accesskey',
  'secretkey',
  'sessiontoken',
  'accesstoken',
  'refreshtoken',
  'apitoken',
  'password',
  'secret',
  'token',
  // the Chatbox AI licence (that service is gone from Rebox, a saved one is still kept safe)
  'licensekey',
  'memorizedmanuallicensekey',
])

/** Names of settings fields that hold a secret: apiKey, accessToken, tavilyApiKey, … */
export function isSecretKey(name: string): boolean {
  return EXACT.has(name.toLowerCase()) || /[a-z]ApiKey$/.test(name)
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * A copy of the settings with `fn` applied to every secret string: the fields named like a secret, and all the
 * values of an MCP server's `env` and `headers` (they carry tokens under any name).
 */
export function mapSecrets<T>(settings: T, fn: (value: string) => string): T {
  const walk = (node: unknown, parents: string[]): unknown => {
    if (Array.isArray(node)) return node.map((item) => walk(item, parents))
    if (!isObject(node)) return node
    const inMcpSecrets =
      parents.length >= 2 &&
      parents[parents.length - 2] === 'transport' &&
      (parents[parents.length - 1] === 'env' || parents[parents.length - 1] === 'headers')
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string' && value !== '' && (inMcpSecrets || isSecretKey(key))) out[key] = fn(value)
      else out[key] = walk(value, [...parents, key])
    }
    return out
  }
  return walk(settings, []) as T
}

export class SettingsSecrets {
  /** plain text → the ciphertext it was last written as: unchanged secrets keep their ciphertext between writes */
  private readonly written = new Map<string, string>()
  /** ciphertext → plain text */
  private readonly read = new Map<string, string>()
  private reported = new Set<string>()

  constructor(
    private readonly box: SecretBox,
    private readonly log: (message: string, error?: unknown) => void = () => undefined
  ) {}

  encrypted(): boolean {
    return this.box.available()
  }

  /** For writing: secrets become ciphertext (text already encrypted, and everything when unavailable, is left) */
  encrypt<T>(settings: T): T {
    if (!this.box.available()) return settings
    return mapSecrets(settings, (value) => {
      if (value.startsWith(ENC_PREFIX)) return value
      const known = this.written.get(value)
      if (known) return known
      try {
        const cipher = `${ENC_PREFIX}${this.box.encrypt(value)}`
        this.written.set(value, cipher)
        this.read.set(cipher, value)
        return cipher
      } catch (error) {
        this.log('secrets: a value could not be encrypted, it is kept as plain text', error)
        return value
      }
    })
  }

  /** For reading: ciphertext becomes plain text (what cannot be decrypted, and everything when unavailable, is left) */
  decrypt<T>(settings: T): T {
    if (!this.box.available()) return settings
    return mapSecrets(settings, (value) => {
      if (!value.startsWith(ENC_PREFIX)) return value
      const known = this.read.get(value)
      if (known !== undefined) return known
      try {
        const plain = this.box.decrypt(value.slice(ENC_PREFIX.length))
        this.read.set(value, plain)
        this.written.set(plain, value)
        return plain
      } catch (error) {
        if (!this.reported.has(value)) {
          this.reported.add(value)
          this.log(
            'secrets: a saved key cannot be decrypted (the system keyring changed, or access was refused)',
            error
          )
        }
        return value
      }
    })
  }
}
