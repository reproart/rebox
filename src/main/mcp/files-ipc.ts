import path from 'node:path'
import { app, ipcMain } from 'electron'
import { previewChange } from './files-server'
import { FilesUndo } from './files-undo'
import { getSettings } from '../store-node'
import { runSystemScript, ScriptApprovals, scriptHash } from '../skill-system-script'
import { enhanceEnv } from './ipc-stdio-transport'
import { askToRunSkillScript, getMcpTrust } from './mcp-trust-electron'
import { runScript } from './script-runner'
import { runSkillScript } from './skill-script'

let undo: FilesUndo | null = null

/** Saved copies for reverting the Files server's changes (userData/files-undo) */
export function getFilesUndo(): FilesUndo {
  undo ??= new FilesUndo(path.join(app.getPath('userData'), 'files-undo'))
  return undo
}

/** calculate: the run_script engine without any file access */
const noFiles = {
  resolveSync(): string {
    throw new Error('This script has no file access')
  },
}
export const CALCULATE_TIMEOUT_MS = 5000

let scriptApprovals: ScriptApprovals | null = null
/** The system scripts the user allowed to run without asking (userData/skill-script-approvals.json, written only here) */
function getScriptApprovals(): ScriptApprovals {
  scriptApprovals ??= new ScriptApprovals(path.join(app.getPath('userData'), 'skill-script-approvals.json'))
  return scriptApprovals
}

/** The first folder the user shared with the Files tools (and trusts), where a system script may work */
function sharedFolder(): string | null {
  try {
    return getMcpTrust().trustedFolders(getSettings().mcp?.fileAccess?.folders ?? [])[0] ?? null
  } catch {
    return null
  }
}

export function registerFilesHandlers() {
  ipcMain.handle('skill-script:run-system', (_event, run: unknown) =>
    runSystemScript(run as never, {
      confirm: askToRunSkillScript,
      approvals: getScriptApprovals(),
      env: async () => ({ ...process.env, ...((await enhanceEnv()) ?? {}) }),
      sharedFolder,
    })
  )
  ipcMain.handle(
    'skill-script:is-allowed',
    (_event, runtime: unknown, code: unknown) =>
      typeof runtime === 'string' && typeof code === 'string' && getScriptApprovals().has(scriptHash(runtime, code))
  )
  ipcMain.handle(
    'skill-script:forget',
    (_event, runtime: unknown, code: unknown) =>
      typeof runtime === 'string' && typeof code === 'string' && getScriptApprovals().remove(scriptHash(runtime, code))
  )
  ipcMain.handle('calc:run', async (_event, code: string) => {
    try {
      return { result: await runScript(code, { paths: noFiles, allowWrite: false, timeoutMs: CALCULATE_TIMEOUT_MS }) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  ipcMain.handle('skill-script:run', (_event, code: unknown, input: unknown) => runSkillScript(code, input))
  // Rebox: the preview reads the file, so it sees only folders the user trusted (mcp-trust.ts), not
  // whatever folders the page passes
  ipcMain.handle('files:preview-change', (_event, folders: string[], toolName: string, args: unknown) =>
    previewChange(getMcpTrust().trustedFolders(Array.isArray(folders) ? folders : []), toolName, args)
  )
  ipcMain.handle('files:undo-status', (_event, id: string) => getFilesUndo().status(id))
  ipcMain.handle('files:revert', async (_event, id: string) => {
    try {
      await getFilesUndo().revert(id)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
