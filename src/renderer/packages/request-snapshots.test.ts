import { describe, expect, it } from 'vitest'
import { keepRequest, keptRequest, SNAPSHOTS_KEPT } from './request-snapshots'

describe('request snapshots', () => {
  it('are kept for the last answers only', () => {
    for (let i = 0; i <= SNAPSHOTS_KEPT; i++) {
      keepRequest(`m${i}`, { tools: [], messages: [{ role: 'user', content: `question ${i}` }] })
    }
    expect(keptRequest('m0')).toBeUndefined()
    expect(keptRequest('m1')).toContain('question 1')
    expect(keptRequest(`m${SNAPSHOTS_KEPT}`)).toContain(`question ${SNAPSHOTS_KEPT}`)
  })
})
