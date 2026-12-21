// @vitest-environment node
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import zlib from 'node:zlib'
import iconv from 'iconv-lite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractPage } from './extract'
import { fetchPage } from './fetch-page'
import { webFetch } from './index'
import { BlockedUrlError, guardedLookup } from './ssrf-guard'

let server: http.Server
let base = ''
const opts = { allowPrivate: true }

const article = `<!doctype html><html><head><title>Docs page</title></head><body>
<nav><a href="/menu">menu</a></nav>
<article><h1>Hello Rebox</h1>
<p>${'This is the main article text that Readability should keep. '.repeat(12)}</p>
<h2>Install</h2><ul><li>first <a href="/rel">item</a></li><li>second</li></ul>
<pre>npm install rebox</pre>
<table><tr><th>Name</th><th>Size</th></tr><tr><td>a</td><td>1</td></tr></table>
<script>alert(1)</script>
</article><footer>footer junk</footer></body></html>`

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? ''
    if (url === '/article') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(article)
    } else if (url === '/gzip') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' })
      res.end(zlib.gzipSync(article))
    } else if (url === '/cp1251') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1251' })
      res.end(
        iconv.encode(
          `<html><head><title>Привет</title></head><body><p>${'Русский текст страницы. '.repeat(30)}</p></body></html>`,
          'win1251'
        )
      )
    } else if (url === '/meta-cp1251') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(
        iconv.encode(
          `<html><head><meta charset="windows-1251"><title>Мета</title></head><body><p>${'Кодировка из meta. '.repeat(30)}</p></body></html>`,
          'win1251'
        )
      )
    } else if (url === '/redirect') {
      res.writeHead(302, { Location: '/article' })
      res.end()
    } else if (url === '/loop') {
      res.writeHead(302, { Location: '/loop' })
      res.end()
    } else if (url === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('x'.repeat(200_000))
    } else if (url === '/huge-page') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(Buffer.alloc(6 * 1024 * 1024, 'x'))
    } else if (url === '/huge.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' })
      res.end(Buffer.alloc(6 * 1024 * 1024, 'x'))
    } else if (url === '/huge-octet.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(Buffer.alloc(6 * 1024 * 1024, 'x'))
    } else if (url === '/echo-headers') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          accept: req.headers.accept,
          referer: req.headers.referer ?? null,
          cookie: req.headers.cookie ?? null,
        })
      )
    } else if (url === '/image') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(Buffer.from([1, 2, 3]))
    } else if (url === '/doc.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' })
      res.end(Buffer.from('%PDF-fake'))
    } else if (url === '/menus-shell') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        `<html><head><title>Talk</title><meta name="description" content="Short summary."/></head><body><div id="app"></div><div><h4>Company</h4><ul>${[
          'About',
          'Careers',
          'Blog',
          'News',
          'Events',
        ]
          .map((n) => `<li><a href="/${n}">${n}</a></li>`)
          .join('')}</ul></div><script>fetch('/api')</script></body></html>`
      )
    } else if (url === '/headlines') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        `<html><head><title>Front</title></head><body><ul>${[1, 2, 3, 4, 5, 6]
          .map((n) => `<li><a href="/n${n}">A long headline of the news item number ${n} on the front page</a></li>`)
          .join('')}</ul><script>1</script></body></html>`
      )
    } else if (url === '/spa') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html><head><title>App</title></head><body><div id="root"></div><script>1</script></body></html>')
    } else if (url === '/forbidden') {
      res.writeHead(403)
      res.end('no bots')
    } else if (url === '/slow') {
      // never answers
    } else if (url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"a":1}')
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

describe('webFetch', () => {
  it('turns an article into markdown and drops nav, footer and scripts', async () => {
    const r = await webFetch(`${base}/article`, opts)
    expect(r.title).toMatch(/Hello Rebox|Docs page/)
    expect(r.content).toContain('main article text')
    expect(r.content).toContain('## Install')
    expect(r.content).toMatch(/- first \[item\]\(http:\/\/127\.0\.0\.1:\d+\/rel\)/)
    expect(r.content).toContain('```\nnpm install rebox\n```')
    expect(r.content).toContain('| Name | Size |')
    expect(r.content).not.toContain('alert(1)')
    expect(r.content).not.toContain('footer junk')
  })

  it('decompresses gzip', async () => {
    const r = await webFetch(`${base}/gzip`, opts)
    expect(r.content).toContain('main article text')
  })

  it('decodes windows-1251 from the header and from <meta>', async () => {
    expect((await webFetch(`${base}/cp1251`, opts)).content).toContain('Русский текст')
    expect((await webFetch(`${base}/meta-cp1251`, opts)).content).toContain('Кодировка из meta')
  })

  it('follows redirects and reports the final url', async () => {
    const r = await webFetch(`${base}/redirect`, opts)
    expect(r.url).toBe(`${base}/article`)
  })

  it('gives up on redirect loops', async () => {
    await expect(webFetch(`${base}/loop`, opts)).rejects.toThrow(/Too many redirects/)
  })

  it('reports HTTP errors', async () => {
    await expect(webFetch(`${base}/nope`, opts)).rejects.toThrow(/HTTP 404/)
  })

  it('refuses images and other binary content', async () => {
    await expect(webFetch(`${base}/image`, opts)).rejects.toThrow(/Cannot read/)
  })

  it('returns plain text and json as is', async () => {
    expect((await webFetch(`${base}/json`, opts)).content).toBe('{"a":1}')
  })

  it('hands documents to the injected parser', async () => {
    const r = await webFetch(`${base}/doc.pdf`, { ...opts, parseDocument: async () => 'parsed pdf text' })
    expect(r.content).toBe('parsed pdf text')
    expect(r.title).toBe('doc.pdf')
  })

  it('aborts on signal and on timeout', async () => {
    const ctrl = new AbortController()
    const p = webFetch(`${base}/slow`, { ...opts, signal: ctrl.signal })
    setTimeout(() => ctrl.abort(), 50)
    await expect(p).rejects.toThrow()
    await expect(webFetch(`${base}/slow`, { ...opts, timeoutMs: 100 })).rejects.toThrow()
  })
})

describe('browser fallback', () => {
  const rendered = (html: string) => async (u: string) => ({ url: u, html })
  const body = `<html><head><title>Rendered</title></head><body><main><h1>Built by script</h1><p>${'Real content. '.repeat(40)}</p></main></body></html>`

  it('renders a page that is an empty shell', async () => {
    const r = await webFetch(`${base}/spa`, { ...opts, renderPage: rendered(body) })
    expect(r.content).toContain('Built by script')
  })

  it('renders a page that has only the menus of the site around an empty place', async () => {
    const calls: string[] = []
    const r = await webFetch(`${base}/menus-shell`, {
      ...opts,
      renderPage: async (u) => {
        calls.push(u)
        return { url: u, html: body }
      },
    })
    expect(calls).toHaveLength(1)
    expect(r.content).toContain('Built by script')
  })

  it('keeps the page with its menus when the browser found no more text', async () => {
    const r = await webFetch(`${base}/menus-shell`, {
      ...opts,
      renderPage: rendered('<html><body><p>x</p></body></html>'),
    })
    expect(r.content).toContain('Short summary.')
    expect(r.content).toContain('Careers')
  })

  it('keeps the page with its menus when the browser fails, and does not open it for a list of headlines', async () => {
    const failed = await webFetch(`${base}/menus-shell`, {
      ...opts,
      renderPage: async () => {
        throw new Error('The page did not finish loading in 25 s')
      },
    })
    expect(failed.content).toContain('Careers')
    let opened = 0
    await webFetch(`${base}/headlines`, {
      ...opts,
      renderPage: async (u) => {
        opened++
        return { url: u, html: body }
      },
    })
    expect(opened).toBe(0)
  })

  it('keeps the plain result when the rendered page is no better', async () => {
    const r = await webFetch(`${base}/spa`, { ...opts, renderPage: rendered('<html><body></body></html>') })
    expect(r.title).toBe('App')
  })

  it('does not open the browser for a page that already has text', async () => {
    let called = false
    await webFetch(`${base}/article`, {
      ...opts,
      renderPage: async (u) => {
        called = true
        return { url: u, html: body }
      },
    })
    expect(called).toBe(false)
  })

  it('tries the browser after 403 and gives the original error when it fails too', async () => {
    const ok = await webFetch(`${base}/forbidden`, { ...opts, renderPage: rendered(body) })
    expect(ok.content).toContain('Built by script')
    await expect(
      webFetch(`${base}/forbidden`, {
        ...opts,
        renderPage: async () => {
          throw new Error('window failed')
        },
      })
    ).rejects.toThrow(/HTTP 403/)
  })

  it('does not use the browser for 404', async () => {
    let called = false
    await expect(
      webFetch(`${base}/nope`, {
        ...opts,
        renderPage: async (u) => {
          called = true
          return { url: u, html: body }
        },
      })
    ).rejects.toThrow(/HTTP 404/)
    expect(called).toBe(false)
  })

  it('reports an anti-bot challenge instead of its text', async () => {
    const challenge =
      '<html><head><title>Just a moment...</title></head><body><p>Checking your browser</p></body></html>'
    await expect(webFetch(`${base}/spa`, { ...opts, renderPage: rendered(challenge) })).rejects.toThrow(/anti-bot/)
  })

  it('reports a challenge page that is longer than the old 300-character limit', async () => {
    const text = 'This website uses a security service to protect itself from bots. '.repeat(6)
    const challenge = `<html><head><title>Just a moment...</title></head><body><h2>Performing security verification</h2><p>${text}</p></body></html>`
    expect(text.length).toBeGreaterThan(300)
    await expect(webFetch(`${base}/spa`, { ...opts, renderPage: rendered(challenge) })).rejects.toThrow(/anti-bot/)
  })

  it('says anti-bot, not just 403, when the browser meets a challenge after a refused download', async () => {
    const challenge =
      '<html><head><title>Just a moment...</title></head><body><p>Checking your browser</p></body></html>'
    await expect(webFetch(`${base}/forbidden`, { ...opts, renderPage: rendered(challenge) })).rejects.toThrow(
      /anti-bot/
    )
  })

  it('reports a block page by its text when the title says nothing', async () => {
    const page =
      "<html><head><title>www.reddit.com</title></head><body><p>You've been blocked by network security.</p><p>To continue, log in to your Reddit account or use your developer token.</p></body></html>"
    await expect(webFetch(`${base}/spa`, { ...opts, renderPage: rendered(page) })).rejects.toThrow(/anti-bot/)
  })

  it('reports a proof-of-work check page by its address and cookie text', async () => {
    const page =
      '<html><head><title>Reddit</title></head><body><p>Let us know your cookie preferences. Reddit uses cookies and similar technologies to deliver our services.</p></body></html>'
    await expect(
      webFetch(`${base}/spa`, {
        ...opts,
        renderPage: async () => ({
          url: 'https://www.reddit.com/r/x/?solution=ab&js_challenge=1&jsc_token=cd',
          html: page,
        }),
      })
    ).rejects.toThrow(/anti-bot/)
  })

  it('returns the address without the parameters of a solved check', async () => {
    const page = `<html><head><title>programming</title></head><body><main><h1>r/programming</h1>${'<p>A post title that is long enough to be real page text for the reader. </p>'.repeat(40)}</main></body></html>`
    const r = await webFetch(`${base}/spa`, {
      ...opts,
      renderPage: async () => ({
        url: 'https://www.reddit.com/r/programming/?sort=new&solution=ab12&js_challenge=1&jsc_token=cd34&jsc_orig_r=',
        html: page,
      }),
    })
    expect(r.url).toBe('https://www.reddit.com/r/programming/?sort=new')
  })

  it('does not mistake a long article for a challenge', async () => {
    const article = `<html><head><title>How CAPTCHA works</title></head><body><article><h1>How CAPTCHA works</h1>${'<p>A CAPTCHA asks you to verify you are human by solving a puzzle that is easy for people and hard for programs.</p>'.repeat(30)}</article></body></html>`
    const r = await webFetch(`${base}/spa`, { ...opts, renderPage: rendered(article) })
    expect(r.content).toContain('CAPTCHA asks you')
  })
})

describe('fetchPage size cap', () => {
  it('stops at maxBytes and says so', async () => {
    const page = await fetchPage(`${base}/big`, { ...opts, maxBytes: 1000 })
    expect(page.body.length).toBe(1000)
    expect(page.truncated).toBe(true)
  })
})

describe('fetchPage size cap by kind', () => {
  it('cuts a page at 5 MB but lets a document come whole', async () => {
    const page = await fetchPage(`${base}/huge-page`, opts)
    expect(page.truncated).toBe(true)
    expect(page.body.length).toBe(5 * 1024 * 1024)
    const pdf = await fetchPage(`${base}/huge.pdf`, opts)
    expect(pdf.truncated).toBe(false)
    expect(pdf.body.length).toBe(6 * 1024 * 1024)
    // a generic type with a document extension counts as a document
    const octet = await fetchPage(`${base}/huge-octet.pdf`, opts)
    expect(octet.truncated).toBe(false)
  })
})

describe('fetchPage headers', () => {
  it('can ask for a picture with its own Accept and Referer, and sends no cookies', async () => {
    const page = await fetchPage(`${base}/echo-headers`, {
      ...opts,
      headers: { Accept: 'image/webp,image/*', Referer: 'https://site.example/' },
    })
    expect(JSON.parse(page.body.toString())).toEqual({
      accept: 'image/webp,image/*',
      referer: 'https://site.example/',
      cookie: null,
    })
  })
})

describe('SSRF protection is on by default', () => {
  it('refuses the local test server', async () => {
    await expect(webFetch(`${base}/article`)).rejects.toThrow(/private address|local address/)
  })

  it('refuses, at connect time, a name that resolves to loopback (DNS rebinding)', async () => {
    const result = await new Promise<{ err: Error | null }>((resolve) =>
      guardedLookup('localhost', {}, (err) => resolve({ err }))
    )
    expect(result.err).toBeInstanceOf(BlockedUrlError)
  })
})

describe('extractPage on pages without a single article', () => {
  it('keeps every item of a listing, not the one Readability prefers', () => {
    const item = (i: number) =>
      `<article><h2><a href="/post/${i}">Post number ${i} about something</a></h2><p>${`Item ${i} summary text goes here. `.repeat(8)}</p></article>`
    const html = `<html><head><title>All posts</title></head><body><main>${Array.from({ length: 30 }, (_, i) => item(i)).join('')}</main></body></html>`
    const { markdown } = extractPage(html, 'https://example.test/')
    for (const i of [0, 15, 29]) expect(markdown).toContain(`Post number ${i} about`)
  })

  it('still extracts a single article without its menus', () => {
    const links = Array.from({ length: 50 }, (_, i) => `<a href="/m/${i}">menu ${i}</a>`).join(' ')
    const html = `<html><head><title>One</title></head><body><nav>${links}</nav><article><h1>The article</h1>${'<p>A long paragraph of the real article text that matters to the reader. </p>'.repeat(40)}</article></body></html>`
    const { markdown } = extractPage(html, 'https://example.test/')
    expect(markdown).toContain('real article text')
    expect(markdown).not.toContain('menu 49')
  })

  it('reads a bare <pre> document with no html or body tags', () => {
    const { markdown } = extractPage(
      '<pre>Network Working Group  R. Fielding\nRequest for Comments: 2616</pre>',
      'https://example.test/rfc'
    )
    expect(markdown).toContain('Request for Comments: 2616')
  })
})
