import { ipcMain, protocol } from 'electron'
import { IMAGE_SCHEME_PRIVILEGES } from '../shared/answer-images'
import { ARTIFACT_SCHEME } from '../shared/csp'

/**
 * HTML artifacts (a page a model wrote, previewed in the app) are shown in a sandboxed frame. The frame
 * cannot be made of the page's own text (srcdoc, data:, blob:): such a frame inherits the page's
 * Content-Security-Policy (src/shared/csp.ts), and an artifact's scripts would not run. So the window hands
 * the HTML to the main process (`artifact:put`) and the frame loads it from the app's own scheme, where the
 * answer carries a policy of its own: what an artifact can do is what it could always do (scripts, styles,
 * the web), but `sandbox` keeps it in an opaque origin that cannot reach the app, its files or its channels.
 */

const MAX_ARTIFACTS = 20
const MAX_HTML_BYTES = 5 * 1024 * 1024

export const ARTIFACT_CSP = [
  // no same-origin, no top navigation, no popups: the page can run and submit forms, nothing more
  'sandbox allow-scripts allow-forms',
  "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'",
].join('; ')

const ID = /^[A-Za-z0-9-]{8,64}$/

/** HTML kept for the frames, the oldest dropped when there are too many */
const artifacts = new Map<string, string>()

export function putArtifact(id: unknown, html: unknown): string | { error: string } {
  if (typeof id !== 'string' || !ID.test(id)) return { error: 'Invalid artifact id' }
  if (typeof html !== 'string') return { error: 'Invalid artifact content' }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) return { error: 'The artifact is too large to preview' }
  artifacts.delete(id) // it becomes the newest
  artifacts.set(id, html)
  while (artifacts.size > MAX_ARTIFACTS) artifacts.delete(artifacts.keys().next().value as string)
  return `${ARTIFACT_SCHEME}://view/${id}?v=${Date.now()}`
}

export function dropArtifact(id: unknown) {
  if (typeof id === 'string') artifacts.delete(id)
}

/** The answer for an address of the scheme: the page with its policy, or 404 */
export function artifactResponse(address: string): Response {
  let id = ''
  try {
    const url = new URL(address)
    if (url.protocol === `${ARTIFACT_SCHEME}:` && url.hostname === 'view') id = url.pathname.replace(/^\//, '')
  } catch {
    // not an address
  }
  const html = ID.test(id) ? artifacts.get(id) : undefined
  if (html === undefined) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': ARTIFACT_CSP,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * The app's own schemes, declared before the app is ready (in one call: a second one would replace the first).
 * They are standard and secure, so that what is served from them behaves like web content.
 */
export function registerAppSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: ARTIFACT_SCHEME, privileges: { standard: true, secure: true } },
    IMAGE_SCHEME_PRIVILEGES,
  ])
}

/** When the app is ready */
export function registerArtifactProtocol() {
  protocol.handle(ARTIFACT_SCHEME, (request) => artifactResponse(request.url))
  ipcMain.handle('artifact:put', (_event, id: unknown, html: unknown) => putArtifact(id, html))
  ipcMain.handle('artifact:drop', (_event, id: unknown) => dropArtifact(id))
}
