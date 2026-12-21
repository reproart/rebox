import fs from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, session } from 'electron'
import { CHALLENGE_TITLE, CHALLENGE_URL } from './challenge'
import { USER_AGENT } from './fetch-page'
import { createRequestPolicy, type RequestPolicy } from './request-policy'

// Rebox: fallback for pages that build their content with JavaScript or turn away plain HTTP
// clients. The page loads in a hidden, sandboxed window with no access to the app's own session.

// no "persist:" prefix: cookies and storage live in memory only and are wiped after every page
const PARTITION = 'rebox-web-fetch'
const MAX_HTML_CHARS = 5 * 1024 * 1024
const MAX_PARALLEL = 2
const SETTLE_POLL_MS = 400
const SETTLE_MAX_POLLS = 22
// An anti-bot interstitial often solves itself in a few seconds and then reloads the real page
const CHALLENGE_WAIT_MS = 12_000

export interface RenderedPage {
  url: string
  title: string
  html: string
}

export interface RenderOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

let sessionConfigured = false
// request policy per hidden window; a request from any other web contents in this session is refused
const policies = new Map<number, RequestPolicy>()
let running = 0
const waiting: (() => void)[] = []

async function acquire(signal?: AbortSignal): Promise<void> {
  if (running < MAX_PARALLEL) {
    running++
    return
  }
  await new Promise<void>((resolve, reject) => {
    const entry = () => resolve()
    waiting.push(entry)
    signal?.addEventListener(
      'abort',
      () => {
        const i = waiting.indexOf(entry)
        if (i !== -1) waiting.splice(i, 1)
        reject(signal.reason ?? new Error('aborted'))
      },
      { once: true }
    )
  })
}

function release() {
  const next = waiting.shift()
  if (next) next()
  else running--
}

function configureSession() {
  if (sessionConfigured) return
  sessionConfigured = true
  const ses = session.fromPartition(PARTITION)
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (event) => event.preventDefault())
  ses.webRequest.onBeforeRequest(async (details, callback) => {
    const policy = policies.get(details.webContentsId ?? -1)
    const allowed = !!policy && (await policy.allows(details.url, details.resourceType ?? ''))
    // the requests the page has asked for and not yet got an answer to: the page is not done while there are some
    if (allowed && COUNTED.has(details.resourceType ?? '')) pending.set(details.id, details.webContentsId ?? -1)
    callback({ cancel: !allowed })
  })
  const done = (details: { id: number }) => void pending.delete(details.id)
  ses.webRequest.onCompleted(done)
  ses.webRequest.onErrorOccurred(done)
}

/** what holds the page back: its scripts and data, not pictures, fonts, beacons or sockets that may never end */
const COUNTED = new Set(['mainFrame', 'subFrame', 'script', 'stylesheet', 'xhr'])
/** requests of the hidden windows that are on their way: request id → the window */
const pending = new Map<number, number>()
const busy = (wcId: number) => [...pending.values()].filter((id) => id === wcId).length

// A script-built page may call alert(), confirm() or prompt(); in a hidden window that freezes it.
// This preload runs before any page script and turns them into no-ops.
const PRELOAD_SOURCE = `const { webFrame } = require('electron')
webFrame.executeJavaScript('window.alert=()=>{};window.confirm=()=>false;window.prompt=()=>null;')
`

async function ensurePreload(): Promise<string> {
  // the app's private data folder, not a shared temp folder; rewritten every start so it cannot go stale
  const file = path.join(app.getPath('userData'), 'web-fetch-preload.cjs')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, PRELOAD_SOURCE, { mode: 0o600 })
  return file
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function renderPage(url: string, options: RenderOptions = {}): Promise<RenderedPage> {
  const signal = options.signal
  await acquire(signal)
  let win: BrowserWindow | undefined
  try {
    configureSession()
    const preload = await ensurePreload()
    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        partition: PARTITION,
        preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        backgroundThrottling: false,
        spellcheck: false,
      },
    })
    const wc = win.webContents
    const wcId = wc.id
    policies.set(wcId, createRequestPolicy())
    wc.setUserAgent(USER_AGENT)
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))

    const timeoutMs = options.timeoutMs ?? 25_000
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const limits = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The page did not finish loading in ${timeoutMs / 1000} s`)), timeoutMs)
      if (signal?.aborted) reject(signal.reason ?? new Error('aborted'))
      onAbort = () => reject(signal?.reason ?? new Error('aborted'))
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    limits.catch(() => {})

    const work = (async () => {
      try {
        await wc.loadURL(url, { userAgent: USER_AGENT })
      } catch (err) {
        // ERR_ABORTED is a redirect or a script replacing the navigation; the page may still be there
        if (!/ERR_ABORTED/.test(String((err as Error)?.message))) throw err
      }
      // done when the text has stopped growing AND the page has no requests on their way (a page that loads its text
      // from an API after it is drawn: its first text is only the frame); a request that never answers is waited for
      // only as long as the polls last
      const settle = async () => {
        let previous = -1
        let stable = 0
        for (let i = 0; i < SETTLE_MAX_POLLS && stable < 2; i++) {
          await sleep(SETTLE_POLL_MS)
          const length: number = await wc.executeJavaScript('document.body ? document.body.innerText.length : 0')
          stable = length === previous && length > 0 && busy(wcId) === 0 ? stable + 1 : 0
          previous = length
        }
      }
      await settle()
      const onChallenge = () => CHALLENGE_TITLE.test(wc.getTitle()) || CHALLENGE_URL.test(wc.getURL())
      if (onChallenge()) {
        // wait while the title or address still says so; if it changes, the real page is loading
        const until = Date.now() + CHALLENGE_WAIT_MS
        while (Date.now() < until && onChallenge()) await sleep(500)
        await settle()
      }
      const html: string = await wc.executeJavaScript('document.documentElement.outerHTML')
      return { url: wc.getURL(), title: wc.getTitle(), html: html.slice(0, MAX_HTML_CHARS) }
    })()
    work.catch(() => {})
    try {
      return await Promise.race([work, limits])
    } finally {
      clearTimeout(timer)
      if (onAbort) signal?.removeEventListener('abort', onAbort)
      policies.delete(wcId)
      for (const [id, owner] of pending) if (owner === wcId) pending.delete(id)
    }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
    release()
    // the session is shared by parallel renders, so it is wiped when the last one is done
    if (running === 0) {
      const ses = session.fromPartition(PARTITION)
      ses.clearStorageData().catch(() => {})
      ses.clearCache().catch(() => {})
    }
  }
}
