import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCsp, inlineScriptsOf, sha256Source, withCsp } from './csp'

describe('buildCsp', () => {
  const csp = buildCsp(['var a = 1'])
  const directive = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? ''

  it("lets only the app's own scripts run: no unsafe-inline, no unsafe-eval, no remote sites", () => {
    const script = directive('script-src')
    expect(script).toContain("'self'")
    expect(script).toContain("'wasm-unsafe-eval'")
    expect(script).not.toContain("'unsafe-inline'")
    expect(script).not.toContain("'unsafe-eval'")
    expect(script).not.toContain('http')
    expect(script).not.toContain('*')
    expect(script).not.toContain('blob:') // the recorder's worklet is a file of the app, not a blob
  })

  it('allows the one inline script by its hash', () => {
    expect(directive('script-src')).toContain(sha256Source('var a = 1'))
    expect(sha256Source('')).toBe("'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='")
  })

  it("leaves connections open (providers are the user's choice) but closes plugins, forms and base", () => {
    expect(directive('connect-src')).toContain('*')
    expect(directive('object-src')).toBe("object-src 'none'")
    expect(directive('form-action')).toBe("form-action 'none'")
    expect(directive('frame-src')).toBe('frame-src rebox-artifact:')
  })
})

describe('inlineScriptsOf and withCsp', () => {
  const html = `<!doctype html><html><head><title>x</title><script>alert(1)</script><script src="./a.js"></script></head><body><script type="module" src="./b.js"></script><script>  </script></body></html>`

  it('finds the inline scripts, not those with src or empty ones', () => {
    expect(inlineScriptsOf(html)).toEqual(['alert(1)'])
  })

  it('puts the policy first in the head, hashing the inline script', () => {
    const out = withCsp(html)
    expect(out).toMatch(/<head>\s*<meta http-equiv="Content-Security-Policy"/)
    expect(out).toContain(sha256Source('alert(1)'))
  })

  it('fits the real index.html: its inline script is the only one, and is allowed by hash', () => {
    const page = fs.readFileSync(path.resolve(__dirname, '../renderer/index.html'), 'utf8')
    const scripts = inlineScriptsOf(page)
    expect(scripts.length).toBeLessThanOrEqual(1)
    const out = withCsp(page)
    for (const s of scripts) expect(out).toContain(sha256Source(s))
  })
})
