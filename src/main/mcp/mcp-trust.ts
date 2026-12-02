import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Which MCP server commands may start and which folders the Files server may see, decided by the
 * main process. The renderer asks for a stdio server with its command, arguments and env; before
 * this, a script running in the page (a rendering bug, a prompt injection reaching the DOM) could
 * start any program that way. Settings can't be the source of truth, because the renderer writes
 * them. So the main process asks the user itself, in a native dialog the page can't fake or click,
 * and remembers the answer in its own file, which no IPC channel writes.
 *
 * - A stdio command is remembered by a SHA-256 of command, arguments and env (no plain tokens in
 *   the file). A new or changed one asks once.
 * - A Files folder is trusted when the user picked it in the native folder dialog, or allowed it
 *   in the native question.
 * - On the first start with this file missing, what the settings have now is trusted: those
 *   servers ran before the update without asking.
 */

export type StdioParams = { command: string; args?: string[]; env?: Record<string, string> }

type TrustData = {
  version: 1
  commands: string[]
  folders: string[]
  writeFolders: string[]
  /** Shell commands run without the per-run question (set only from a native dialog) */
  shellAutoRun?: boolean
}

export type TrustQuestion =
  | { kind: 'command'; command: string; args: string[]; envKeys: string[] }
  | { kind: 'folders'; folders: string[] }
  | { kind: 'write'; folders: string[] }

export function commandFingerprint(params: StdioParams): string {
  const env = Object.entries(params.env ?? {}).sort(([a], [b]) => a.localeCompare(b))
  return createHash('sha256')
    .update(JSON.stringify([params.command, params.args ?? [], env]))
    .digest('hex')
}

const normalize = (folder: string) => path.resolve(folder)

export class McpTrust {
  private data: TrustData | null = null
  /** One question at a time; parallel starts of the same server ask once */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly ask: (question: TrustQuestion) => Promise<boolean>,
    /** What to trust when the file doesn't exist yet: the servers and folders in the settings */
    private readonly bootstrap: () => { commands: StdioParams[]; folders: string[]; writeFolders?: string[] }
  ) {}

  private load(): TrustData {
    if (this.data) return this.data
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<TrustData>
      this.data = {
        version: 1,
        commands: Array.isArray(parsed.commands) ? parsed.commands : [],
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        writeFolders: Array.isArray(parsed.writeFolders) ? parsed.writeFolders : this.bootstrapWriteFolders(),
        shellAutoRun: parsed.shellAutoRun === true,
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        // a damaged file trusts nothing; the user is asked again
        this.data = { version: 1, commands: [], folders: [], writeFolders: [] }
      } else {
        let initial: { commands: StdioParams[]; folders: string[]; writeFolders?: string[] } = {
          commands: [],
          folders: [],
        }
        try {
          initial = this.bootstrap()
        } catch {
          // no settings to start from
        }
        this.data = {
          version: 1,
          commands: [...new Set(initial.commands.map(commandFingerprint))],
          folders: [...new Set(initial.folders.map(normalize))],
          writeFolders: [...new Set((initial.writeFolders ?? []).map(normalize))],
        }
        this.save()
      }
    }
    return this.data
  }

  /** A file from before write trust existed: the folders the settings already let change files */
  private bootstrapWriteFolders(): string[] {
    try {
      return [...new Set((this.bootstrap().writeFolders ?? []).map(normalize))]
    } catch {
      return []
    }
  }

  private save() {
    if (!this.data) return
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1), { mode: 0o600 })
  }

  /** Only the folders already trusted, without asking (for reads the page requests on its own) */
  trustedFolders(folders: string[]): string[] {
    const data = this.load()
    return folders.filter((f) => data.folders.includes(normalize(f)))
  }

  get shellAutoRun(): boolean {
    return this.load().shellAutoRun === true
  }

  /** Call only after the user chose it in a native dialog, or to turn it off */
  setShellAutoRun(on: boolean) {
    const data = this.load()
    if (data.shellAutoRun === on) return
    data.shellAutoRun = on
    this.save()
  }

  /** A folder the user picked in a native dialog */
  trustFolder(folder: string) {
    const data = this.load()
    const f = normalize(folder)
    if (!data.folders.includes(f)) {
      data.folders.push(f)
      this.save()
    }
  }

  private serially<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** Resolves when the command may start; rejects when the user says no */
  allowCommand(params: StdioParams): Promise<void> {
    return this.serially(async () => {
      const data = this.load()
      const fingerprint = commandFingerprint(params)
      if (data.commands.includes(fingerprint)) return
      const allowed = await this.ask({
        kind: 'command',
        command: params.command,
        args: params.args ?? [],
        envKeys: Object.keys(params.env ?? {}),
      })
      if (!allowed) throw new Error('The user did not allow this MCP server to start.')
      data.commands.push(fingerprint)
      this.save()
    })
  }

  /** Resolves when the Files server may change files in all these folders; rejects when the user says no */
  allowWrite(folders: string[]): Promise<void> {
    return this.serially(async () => {
      const data = this.load()
      const unknown = [...new Set(folders.map(normalize))].filter((f) => !data.writeFolders.includes(f))
      if (!unknown.length) return
      const allowed = await this.ask({ kind: 'write', folders: unknown })
      if (!allowed) throw new Error('The user did not allow the Files tools to change files in these folders.')
      data.writeFolders.push(...unknown)
      this.save()
    })
  }

  /** Resolves when the Files server may see all these folders; rejects when the user says no */
  allowFolders(folders: string[]): Promise<void> {
    return this.serially(async () => {
      const data = this.load()
      const unknown = [...new Set(folders.map(normalize))].filter((f) => !data.folders.includes(f))
      if (!unknown.length) return
      const allowed = await this.ask({ kind: 'folders', folders: unknown })
      if (!allowed) throw new Error('The user did not allow the Files tools to access these folders.')
      data.folders.push(...unknown)
      this.save()
    })
  }
}
