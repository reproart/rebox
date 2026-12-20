// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { uiStore } from './uiStore'

describe('the folded input box (reading mode)', () => {
  beforeEach(() => uiStore.setState({ inputCollapsed: false, quote: '' }))

  it('is open on a start and folds and unfolds', () => {
    expect(uiStore.getState().inputCollapsed).toBe(false)
    uiStore.getState().setInputCollapsed(true)
    expect(uiStore.getState().inputCollapsed).toBe(true)
    uiStore.getState().setInputCollapsed(false)
    expect(uiStore.getState().inputCollapsed).toBe(false)
  })

  it('opens when a passage is quoted, since the quote goes into the box; clearing the quote leaves it be', () => {
    uiStore.getState().setInputCollapsed(true)
    uiStore.getState().setQuote('')
    expect(uiStore.getState().inputCollapsed).toBe(true)
    uiStore.getState().setQuote('> text')
    expect(uiStore.getState().inputCollapsed).toBe(false)
    expect(uiStore.getState().quote).toBe('> text')
  })

  it('is not saved: a new run always starts with the box open', () => {
    uiStore.getState().setInputCollapsed(true)
    const saved = JSON.parse(localStorage.getItem('ui-store') ?? '{}')
    expect(saved.state?.inputCollapsed).toBeUndefined()
  })
})
