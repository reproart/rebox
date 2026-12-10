import { describe, expect, it } from 'vitest'
import { composeVisualHints } from './visual-hints'

describe('hint about tables, diagrams and pictures', () => {
  it('always tells when a table or a diagram helps and when it does not', () => {
    const hint = composeVisualHints({ toolNames: [], webPictures: true })
    expect(hint).toContain('## Visual aids')
    expect(hint).toContain('mermaid')
    expect(hint).toContain('never as decoration')
    expect(hint).not.toContain('## Pictures')
  })

  it('speaks of pictures only when the chat has a source of them', () => {
    const zim = composeVisualHints({ toolNames: ['zim_search', 'zim_read'], webPictures: true })
    expect(zim).toContain('## Pictures')
    expect(zim).toContain('rebox-zim://')
    expect(zim).not.toContain('https://…')
    const web = composeVisualHints({ toolNames: ['web_search', 'parse_link'], webPictures: true })
    expect(web).toContain('Never write the address of a picture you did not get from a tool result')
    expect(web).not.toContain('rebox-zim://')
    expect(composeVisualHints({ toolNames: ['web_search'], webPictures: true })).not.toContain('## Pictures')
  })

  it('leaves out web pictures when they are off, and keeps the limits when there are pictures', () => {
    expect(composeVisualHints({ toolNames: ['parse_link'], webPictures: false })).not.toContain('## Pictures')
    const both = composeVisualHints({ toolNames: ['parse_link', 'zim_read'], webPictures: true })
    expect(both).toContain('At most 3 pictures')
    expect(both).toContain('none already shown')
  })
})
