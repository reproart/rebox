/**
 * Opening a folder that is shared with the model (Settings → Files) in the user's own tools. The page names a
 * folder, the main process opens it only when it is one of the shared folders (src/main/open-folder.ts).
 */

/**
 * The link that makes Visual Studio Code open a folder: `vscode://file/<path>`. It works on every system where
 * VS Code is installed, without the `code` command being in PATH.
 */
export function vscodeFolderUrl(folder: string): string {
  // a Windows path (C:\\Users\\me\\site) becomes C:/Users/me/site; a path of the other systems keeps its slashes
  const slashed = folder.replace(/\\/g, '/')
  const path = slashed.startsWith('/') ? slashed : `/${slashed}`
  return `vscode://file${path
    .split('/')
    // the drive of a Windows path stays as it is: C:
    .map((part) => (/^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)))
    .join('/')}`
}

export type OpenFolderResult = { ok: true } | { ok: false; error: string }
