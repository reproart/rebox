// @vitest-environment jsdom
import { isLanAddress } from '@shared/utils/network_utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { macMayBlockAddress } from './local-network'

const on = (agent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
afterEach(() => vi.restoreAllMocks())

describe('an address on the local network', () => {
  it('is another machine of it, not this computer and not the internet', () => {
    for (const url of ['http://192.168.0.248:8888/v1', 'http://10.0.0.5', 'http://172.20.1.1:80', 'http://nas.local']) {
      expect(isLanAddress(url), url).toBe(true)
    }
    for (const url of [
      'http://127.0.0.1:8888',
      'http://localhost',
      'https://api.openai.com',
      'http://172.32.0.1',
      '',
    ]) {
      expect(isLanAddress(url), url).toBe(false)
    }
    // a name that only looks like an address
    expect(isLanAddress('https://10.example.com')).toBe(false)
  })

  it('may be blocked only on a Mac', () => {
    on('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(macMayBlockAddress('http://192.168.0.248:8888')).toBe(true)
    expect(macMayBlockAddress('192.168.0.248:8888/v1')).toBe(true)
    expect(macMayBlockAddress(undefined)).toBe(false)
    on('Mozilla/5.0 (X11; Linux x86_64)')
    expect(macMayBlockAddress('http://192.168.0.248:8888')).toBe(false)
  })
})
