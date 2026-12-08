import type { MessageContentParts } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { groupContentParts, lastStep, summarizeActivity } from './group-parts'

const text = (t: string) => ({ type: 'text' as const, text: t })
const think = (ms = 1000) => ({ type: 'reasoning' as const, text: 'hmm', duration: ms })
const call = (id: string, toolName: string, state: 'call' | 'result' | 'error' = 'result') => ({
  type: 'tool-call' as const,
  state,
  toolCallId: id,
  toolName,
  args: {},
})

describe('groupContentParts', () => {
  it('leaves text alone and a single step standing', () => {
    const parts: MessageContentParts = [text('a'), call('1', 'parse_link'), text('b')]
    expect(groupContentParts(parts)).toEqual(parts)
    expect(groupContentParts([think()])).toEqual([think()])
  })

  it('makes one group of a run of steps between pieces of text', () => {
    const parts: MessageContentParts = [
      think(),
      call('1', 'parse_link'),
      call('2', 'web_search'),
      think(),
      call('3', 'parse_link'),
      text('answer'),
    ]
    const grouped = groupContentParts(parts)
    expect(grouped).toHaveLength(2)
    expect(grouped[0]).toMatchObject({ type: 'activity_group' })
    expect(grouped[1]).toEqual(text('answer'))
    expect((grouped[0] as { items: unknown[] }).items).toHaveLength(5)
  })

  it('merges consecutive searches into one item, and does not wrap a lone merged search in a group', () => {
    const grouped = groupContentParts([call('1', 'web_search'), call('2', 'web_search')])
    expect(grouped).toHaveLength(1)
    expect(grouped[0]).toMatchObject({ type: 'web_search_group' })
    expect((grouped[0] as { parts: unknown[] }).parts).toHaveLength(2)
  })

  it('keeps separate runs separate when text comes between them', () => {
    const grouped = groupContentParts([think(), call('1', 'web_search'), text('mid'), think(), call('2', 'parse_link')])
    expect(grouped.map((g) => g.type)).toEqual(['activity_group', 'text', 'activity_group'])
  })

  it('treats a search group inside a longer run as one step of the group', () => {
    const grouped = groupContentParts([
      think(),
      call('1', 'web_search'),
      call('2', 'web_search'),
      call('3', 'parse_link'),
    ])
    const group = grouped[0] as { items: { type: string }[] }
    expect(group.items.map((i) => i.type)).toEqual(['reasoning', 'web_search_group', 'tool-call'])
  })
})

describe('summarizeActivity', () => {
  it('counts searches, pages, other tools, failures and thinking time', () => {
    const items = (
      groupContentParts([
        think(2000),
        call('1', 'web_search'),
        call('2', 'web_search'),
        call('3', 'parse_link'),
        call('4', 'parse_link', 'error'),
        call('5', 'mcp__files__read_file'),
        think(500),
      ])[0] as { items: Parameters<typeof summarizeActivity>[0] }
    ).items
    expect(summarizeActivity(items)).toEqual({
      searches: 2,
      pages: 2,
      tools: 1,
      failed: 1,
      thinkingMs: 2500,
      running: false,
    })
  })

  it('notices a running step, and names the last one', () => {
    const items = (
      groupContentParts([think(), call('1', 'parse_link', 'call')])[0] as {
        items: Parameters<typeof summarizeActivity>[0]
      }
    ).items
    expect(summarizeActivity(items).running).toBe(true)
    expect(lastStep(items)).toMatchObject({ type: 'tool-call', toolCallId: '1' })
  })
})
