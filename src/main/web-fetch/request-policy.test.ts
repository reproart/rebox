// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequestPolicy } from './request-policy'

const resolver = async (host: string) => {
  if (host === 'rebind.example') return ['93.184.216.34', '127.0.0.1']
  if (host === 'intranet.example') return ['10.0.0.5']
  if (host === 'nx.example') throw new Error('ENOTFOUND')
  return ['93.184.216.34']
}

describe('browser request policy', () => {
  const policy = createRequestPolicy(resolver)

  it.each([
    ['https://example.com/app.js', 'script'],
    ['https://example.com/api', 'xhr'],
    ['wss://example.com/socket', 'webSocket'],
    ['data:text/plain,hi', 'script'],
    ['http://8.8.8.8/', 'mainFrame'],
  ])('allows %s', async (url, type) => {
    expect(await policy.allows(url, type)).toBe(true)
  })

  it.each([
    ['http://127.0.0.1:8080/admin', 'xhr'],
    ['http://localhost/', 'mainFrame'],
    ['http://169.254.169.254/latest/meta-data/', 'xhr'],
    ['ws://127.0.0.1:9229/', 'webSocket'],
    ['http://[::1]/', 'xhr'],
    ['file:///etc/passwd', 'mainFrame'],
    ['ftp://example.com/x', 'mainFrame'],
    ['https://intranet.example/', 'mainFrame'],
    ['https://rebind.example/', 'xhr'], // one private address among the answers is enough
    ['https://nx.example/', 'mainFrame'],
    ['https://example.com/logo.png', 'image'],
    ['https://example.com/video.mp4', 'media'],
    ['https://example.com/f.woff2', 'font'],
    ['not a url', 'xhr'],
  ])('blocks %s (%s)', async (url, type) => {
    expect(await policy.allows(url, type)).toBe(false)
  })
})
