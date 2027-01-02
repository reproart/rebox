import { createHash } from 'node:crypto'
import { IMAGE_SCHEME } from './answer-images'

/**
 * The Content-Security-Policy of the app's page (a <meta> tag put into index.html by the production build, see
 * electron.vite.config.ts; the packaged page comes from a file, so there is no HTTP header to carry it).
 *
 * What it does: only the scripts the app itself ships run (the bundle, and the one tiny inline script of
 * index.html, by its hash). A script injected into the page, inline or from another site, or `eval`, is
 * refused. What it can't do: limit where the page connects (`connect-src *`), because the providers, local
 * servers and MCP servers are whatever the user sets up; and styles stay inline (Mantine writes them).
 *
 * HTML artifacts are not served from the page: they open in a sandboxed frame whose address is the app's own
 * `rebox-artifact:` scheme (src/main/artifact-protocol.ts) and have a policy of their own, because a frame
 * made from the page's own text (srcdoc, data:, blob:) would inherit this policy and its scripts would not run.
 */

export const ARTIFACT_SCHEME = 'rebox-artifact'

export function sha256Source(code: string): string {
  return `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`
}

export function buildCsp(inlineScripts: string[] = []): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // 'wasm-unsafe-eval': the code highlighter is WebAssembly (not eval of text)
    'script-src': ["'self'", "'wasm-unsafe-eval'", ...inlineScripts.map(sha256Source)],
    'style-src': ["'self'", "'unsafe-inline'"],
    // pictures come from anywhere (links in answers) and from attachments (data, blob); of files only the app's own
    'img-src': ["'self'", '*', `${IMAGE_SCHEME}:`, 'data:', 'blob:', 'about:'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'data:', 'blob:'],
    // providers, local model servers, MCP servers: the user's choice
    'connect-src': ['*', 'data:', 'blob:'],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': [`${ARTIFACT_SCHEME}:`],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'none'"],
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}

/** The bodies of the inline <script> elements (those without src) of an HTML page */
export function inlineScriptsOf(html: string): string[] {
  const found: string[] = []
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/.test(m[1])) continue
    if (m[2].trim() !== '') found.push(m[2])
  }
  return found
}

/** The page with the policy in its <head>, as the first element so that it applies to everything after it */
export function withCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(inlineScriptsOf(html))}" />`
  return html.replace(/<head[^>]*>/i, (head) => `${head}\n    ${meta}`)
}
