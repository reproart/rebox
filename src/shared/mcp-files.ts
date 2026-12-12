/**
 * Rebox's built-in "Files" MCP server: file access in folders the user picked.
 * It runs inside the main process (src/main/mcp/files-server.ts) but is configured like a stdio
 * server, so the renderer's MCP client, tool approval and status UI work unchanged: the main
 * process recognizes this command and connects an in-memory server instead of spawning one.
 */
export const FILES_SERVER_ID = 'files'
export const FILES_SERVER_COMMAND = 'rebox:files'

const WRITE_FLAG = '--write'
const READ_ONLY_FLAG = '--read-only'

export function filesServerArgs(folders: string[], allowWrite: boolean): string[] {
  return [allowWrite ? WRITE_FLAG : READ_ONLY_FLAG, ...folders]
}

export function parseFilesServerArgs(args: string[]): { folders: string[]; allowWrite: boolean } {
  return {
    allowWrite: args.includes(WRITE_FLAG),
    folders: args.filter((a) => a !== WRITE_FLAG && a !== READ_ONLY_FLAG),
  }
}

/** How many folders that were shared before are remembered, for sharing them again with one click */
export const RECENT_FOLDERS_MAX = 8

/** The list of recent folders after `folder` was taken off sharing: it goes first, without repeats */
export function rememberFolder(recent: string[] | undefined, folder: string, max = RECENT_FOLDERS_MAX): string[] {
  return [folder, ...(recent ?? []).filter((f) => f !== folder)].slice(0, max)
}

/** The name of a folder for a short label: its last part, whatever the separator */
export function folderLabel(folder: string): string {
  const parts = folder.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? folder
}

/**
 * Key in a Files tool result's _meta: the change can be reverted (see src/main/mcp/files-undo.ts).
 * The value is one change, or a list of them (a script that wrote several files, one record each).
 */
export const FILES_UNDO_META_KEY = 'rebox/undo'

export interface FilesUndoInfo {
  id: string
  /** the changed file as it is now (for a move: where it was moved to; for a delete: where it was) */
  file: string
}

export type FilesUndoStatus = 'available' | 'reverted' | 'changed' | 'expired'

/** Tools whose approval dialog shows a diff of the file */
export const FILES_DIFF_TOOLS = new Set(['write_file', 'edit_file'])

export type FilesChangePreview =
  | { file: string; before: string | null; after: string }
  | { file?: string; error: string }
