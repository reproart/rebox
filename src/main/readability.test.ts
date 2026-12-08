// @vitest-environment node
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readability, readLimitedText } from './readability'

let server: http.Server
let base = ''

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><html><head><title>Test page</title></head><body>
        <nav>menu menu menu</nav>
        <article><h1>Hello Rebox</h1>
        <p>${'This is the main article text that should be extracted by Readability. '.repeat(20)}</p>
        </article></body></html>`)
    } else if (req.url === '/plain') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('just text')
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

describe('readability (local link parsing)', () => {
  it('extracts title and article text from html', async () => {
    const result = await readability(`${base}/article`)
    expect(result.title).toMatch(/Test page|Hello Rebox/)
    expect(result.text).toContain('main article text')
  })

  it('returns plain text bodies as-is', async () => {
    const result = await readability(`${base}/plain`)
    expect(result.text).toBe('just text')
  })

  it('truncates to maxLength', async () => {
    const result = await readability(`${base}/article`, { maxLength: 50 })
    expect(result.text.length).toBeLessThanOrEqual(51)
  })

  it('rejects non-http protocols and http errors', async () => {
    await expect(readability('file:///etc/passwd')).rejects.toThrow(/protocol/)
    await expect(readability(`${base}/missing`)).rejects.toThrow(/404/)
  })
})

describe('readLimitedText', () => {
  it('reads a small body', async () => {
    expect(await readLimitedText(new Response('hello'))).toBe('hello')
  })
  it('refuses a body over the limit, with or without Content-Length', async () => {
    await expect(readLimitedText(new Response('x'.repeat(100)), 10)).rejects.toThrow(/too large/)
    await expect(
      readLimitedText(new Response('x'.repeat(100), { headers: { 'content-length': '100' } }), 10)
    ).rejects.toThrow(/too large/)
  })
})
