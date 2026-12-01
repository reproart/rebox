#!/usr/bin/env node
// Rebox behaviour eval: runs eval/cases.json in a real Rebox build through the Chrome DevTools
// Protocol, each question in a new chat, and checks the answers. See eval/README.md.
//
//   node eval/run.mjs --app release/build/linux-arm64-unpacked/rebox --profile /tmp/rebox-eval-profile \
//     [--model openrouter:thinkingmachines/inkling-2-mini] [--rules on|off] [--only calc,date] \
//     [--port 9394] [--timeout 300] [--out eval/results/run.json]
//
// The profile folder is a COPY of a Rebox profile with your providers set up; the script changes
// its settings (Files folder, default model, working rules) and never touches your own profile.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split(/\s*--/)
    .filter(Boolean)
    .map((a) => {
      const [k, ...v] = a.split(' ')
      return [k, v.join(' ') || 'true']
    })
)
if (!args.app || !args.profile) {
  console.error('usage: node eval/run.mjs --app <rebox binary> --profile <copy of a profile> [options]')
  process.exit(2)
}
const port = Number(args.port ?? 9394)
const timeoutMs = Number(args.timeout ?? 300) * 1000
const only = args.only ? new Set(args.only.split(',')) : null
const cases = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8')).filter((c) => !only || only.has(c.id))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- profile: a fresh copy of the fixtures, read-only, as the Files folder ----
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebox-eval-files-'))
fs.cpSync(path.join(here, 'fixtures'), workdir, { recursive: true })
const configPath = path.join(args.profile, 'config.json')
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
const s = config.settings
s.mcp.fileAccess = { folders: [workdir], allowWrite: false }
if (!s.mcp.enabledBuiltinServers.includes('files')) s.mcp.enabledBuiltinServers.push('files')
s.mcp.allowedTools = {}
if (s.expert) s.expert.confirm = false
if (args.rules) s.workingRules = args.rules !== 'off'
if (args.model) {
  const [provider, ...model] = args.model.split(':')
  s.defaultChatModel = { provider, model: model.join(':') }
}
fs.writeFileSync(configPath, JSON.stringify(config))
for (const f of fs.readdirSync(args.profile)) if (f.startsWith('Singleton')) fs.rmSync(path.join(args.profile, f))

// ---- app and CDP ----
const app = spawn(args.app, [`--user-data-dir=${args.profile}`, `--remote-debugging-port=${port}`], {
  stdio: 'ignore',
  detached: true,
})
const quit = () => {
  try {
    process.kill(-app.pid)
  } catch {}
}
process.on('exit', quit)

let page
for (let i = 0; i < 60 && !page; i++) {
  await sleep(1000)
  page = await fetch(`http://127.0.0.1:${port}/json`)
    .then((r) => r.json())
    .then((t) => t.find((x) => x.type === 'page'))
    .catch(() => undefined)
}
if (!page) throw new Error('Rebox did not start with remote debugging')
await sleep(4000)
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let seq = 0
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++seq
    const on = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id !== id) return
      ws.removeEventListener('message', on)
      resolve(msg.result)
    }
    ws.addEventListener('message', on)
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) =>
  (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value

const generating = () => evaluate(`!!document.querySelector('button[style*="dark-filled"]')`)

/** The newest message of the open chat, from IndexedDB: final text, tool calls, tokens */
const lastMessage = () =>
  evaluate(`(async () => {
    const id = location.hash.split('/session/')[1]
    const db = await new Promise((res, rej) => { const r = indexedDB.open('chatboxstore'); r.onsuccess = () => res(r.result); r.onerror = rej })
    const store = db.transaction(db.objectStoreNames[0]).objectStore(db.objectStoreNames[0])
    const v = await new Promise((res) => { const r = store.get('session:' + id); r.onsuccess = () => res(r.result) })
    const s = typeof v === 'string' ? JSON.parse(v) : v
    const m = s.messages.at(-1)
    const parts = m.contentParts || []
    const lastTool = parts.map((p) => p.type).lastIndexOf('tool-call')
    return {
      text: parts.slice(lastTool + 1).filter((p) => p.type === 'text').map((p) => p.text).join('\\n'),
      tools: parts.filter((p) => p.type === 'tool-call').map((p) => p.toolName.replace(/^mcp__[^_]+__/, '') + (p.state === 'error' ? '!' : '')),
      error: m.error || undefined,
      tokens: m.usage?.totalTokens ?? m.tokensUsed,
    }
  })()`)

// ---- run ----
const results = []
for (const c of cases) {
  await evaluate(`document.querySelector('[data-testid="new-chat-button"]')?.click()`)
  await sleep(1500)
  await evaluate(`(() => { const t = document.querySelector('textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(c.q)}); t.dispatchEvent(new Event('input', { bubbles: true })); t.focus() })()`)
  for (const type of ['rawKeyDown', 'char', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'char' ? '\r' : undefined })
  }
  const started = Date.now()
  await sleep(2000)
  let idle = 0
  while (idle < 2 && Date.now() - started < timeoutMs) {
    await sleep(2000)
    idle = (await generating()) ? 0 : idle + 1
  }
  const timedOut = idle < 2
  if (timedOut) await evaluate(`document.querySelector('button[style*="dark-filled"]')?.click()`)
  await sleep(1000)
  const m = await lastMessage()
  const text = m?.text ?? ''
  const failed = [
    ...(c.must ?? []).filter((re) => !new RegExp(re, 'iu').test(text)).map((re) => `missing /${re}/`),
    ...(c.mustNot ?? []).filter((re) => new RegExp(re, 'iu').test(text)).map((re) => `has /${re}/`),
    ...(timedOut ? ['timed out'] : []),
    ...(m ? [] : ['the answer could not be read from the app (harness problem, not the model)']),
  ]
  const r = { id: c.id, pass: failed.length === 0, failed, seconds: Math.round((Date.now() - started) / 1000), ...m }
  results.push(r)
  console.log(`${r.pass ? 'PASS' : 'FAIL'} ${c.id.padEnd(9)} ${String(r.seconds).padStart(4)} s  tools: ${r.tools?.join(', ') || '-'}${failed.length ? `\n     ${failed.join('; ')}` : ''}`)
}

const passed = results.filter((r) => r.pass).length
console.log(`\n${passed}/${results.length} passed  (model: ${args.model ?? 'profile default'}, working rules: ${args.rules ?? 'profile setting'})`)
const out = args.out ?? path.join(here, 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify({ args, date: new Date().toISOString(), passed, total: results.length, results }, null, 1))
console.log(`results: ${out}`)
ws.close()
quit()
fs.rmSync(workdir, { recursive: true, force: true })
process.exit(0)
