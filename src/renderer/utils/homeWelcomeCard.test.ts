import { describe, expect, it } from 'vitest'
import { getHomeWelcomeCardMode } from './homeWelcomeCard'

describe('getHomeWelcomeCardMode', () => {
  it('asks to set up a provider only while there is none', () => {
    expect(getHomeWelcomeCardMode({ providerCount: 0 })).toBe('setup')
    expect(getHomeWelcomeCardMode({ providerCount: 2 })).toBe('none')
  })
})
