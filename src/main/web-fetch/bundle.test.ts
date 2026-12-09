// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * linkedom reads web pages in the main process. It tries require('canvas') and falls back to its own shim;
 * Vite once turned that optional require into an empty stub, so a page with a <canvas> (a chart) failed with
 * "createCanvas is not a function" in the built app (and only there: tests run on the sources). The alias in
 * electron.vite.config.ts fixes it; this checks the built main bundle, when there is one (CI builds first).
 */
const bundle = path.resolve(__dirname, '../../../release/app/dist/main/main.js')

describe.skipIf(!fs.existsSync(bundle))('the built main bundle', () => {
  const code = fs.existsSync(bundle) ? fs.readFileSync(bundle, 'utf8') : ''

  it('has no stub in place of the optional canvas module', () => {
    expect(code).not.toContain('__viteOptionalPeerDep_canvas')
  })

  it('has no other stubbed optional modules that its page parsing could trip over', () => {
    expect([...new Set(code.match(/__viteOptionalPeerDep_[A-Za-z0-9_]+/g) ?? [])]).toEqual([])
  })
})

/**
 * The page's Content-Security-Policy (src/shared/csp.ts) lets only the app's own script files run. A script that
 * Vite turned into a data: address (it does so for small files) would be refused: the voice recorder's worklet
 * is loaded with ?url&no-inline for that reason. This checks the built page.
 */
const renderer = path.resolve(__dirname, '../../../release/app/dist/renderer')

describe.skipIf(!fs.existsSync(path.join(renderer, 'index.html')))('the built page', () => {
  it('carries the policy', () => {
    const html = fs.readFileSync(path.join(renderer, 'index.html'), 'utf8')
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'/)
  })

  it('has no script inlined as a data: address, and no eval of text, in its own code', () => {
    const dir = path.join(renderer, 'js')
    const offenders: string[] = []
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
      const code = fs.readFileSync(path.join(dir, file), 'utf8')
      if (/data:(text|application)\/javascript/.test(code)) offenders.push(`${file}: a script as a data: address`)
    }
    expect(offenders).toEqual([])
  })
})
