// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { assertPublicUrl, BlockedUrlError, isPrivateAddress } from './ssrf-guard'

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '127.8.8.8',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.1.2.3',
    '64:ff9b::a00:1',
    'ff02::1',
    '2001:db8::1',
    'not-an-ip',
    '[::1]',
    'fe80::1%eth0',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true)
  })

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.15.0.1',
    '172.32.0.1',
    '93.184.216.34',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
  ])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false)
  })
})

describe('assertPublicUrl', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://example.com/x',
    'http://localhost:3000/',
    'http://app.localhost/',
    'http://printer.local/',
    'http://127.0.0.1/',
    'http://2130706433/', // decimal form of 127.0.0.1
    'http://0x7f.1/',
    'http://017700000001/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://user:pass@example.com/',
  ])('rejects %s', (url) => {
    expect(() => assertPublicUrl(new URL(url))).toThrow(BlockedUrlError)
  })

  it('accepts ordinary public URLs', () => {
    expect(() => assertPublicUrl(new URL('https://example.com/a?b=1'))).not.toThrow()
    expect(() => assertPublicUrl(new URL('http://8.8.8.8/'))).not.toThrow()
  })
})
