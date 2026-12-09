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
