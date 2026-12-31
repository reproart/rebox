// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { uiStore } from './uiStore'

const base = (id: number) => ({ id, name: `base ${id}` })

describe('the sources of the chats', () => {
  beforeEach(() => uiStore.setState({ sessionKnowledgeBaseMap: {}, sessionZimMap: {} }))

  it('are saved, so that a chat has them after a restart', () => {
    uiStore.getState().setSessionKnowledgeBases('c1', [base(1)])
    uiStore.getState().setSessionZimBooks('c1', [{ id: 'wiki', title: 'Wikipedia' }])
    const { name, partialize } = uiStore.persist.getOptions()
    expect(name).toBe('ui-store')
    expect(partialize?.(uiStore.getState())).toMatchObject({
      sessionKnowledgeBaseMap: { c1: [base(1)] },
      sessionZimMap: { c1: [{ id: 'wiki', title: 'Wikipedia' }] },
    })
  })

  it('lose a base that was deleted, and go with their chat', () => {
    uiStore.getState().setSessionKnowledgeBases('c1', [base(1), base(2)])
    uiStore.getState().setSessionKnowledgeBases('c2', [base(2)])
    uiStore.getState().setSessionZimBooks('c1', [{ id: 'wiki', title: 'Wikipedia' }])
    uiStore.getState().keepKnowledgeBases([1, 3])
    expect(uiStore.getState().sessionKnowledgeBaseMap).toEqual({ c1: [base(1)] })
    const before = uiStore.getState().sessionKnowledgeBaseMap
    uiStore.getState().keepKnowledgeBases([1, 3])
    expect(uiStore.getState().sessionKnowledgeBaseMap).toBe(before)
    uiStore.getState().removeSessionKnowledgeBase('c1')
    expect(uiStore.getState().sessionKnowledgeBaseMap).toEqual({})
    expect(uiStore.getState().sessionZimMap).toEqual({})
  })
})
