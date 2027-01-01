// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredProject } from '@/hooks/useProjects'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))

import { HomeTags } from './HomeTags'

const project = (tag: string, name: string) =>
  ({ tag, name, tasks: [{ done: false }, { done: true }] }) as unknown as StoredProject
// the most used first
const many = ['work', 'ai', 'zim', 'home', ...Array.from({ length: 20 }, (_, i) => `t${i + 1}`)].map((tag) => ({ tag }))
const onTag = vi.fn()
const show = (o: { chosen?: string; tags?: { tag: string }[] } = {}) =>
  render(
    <MantineProvider>
      <HomeTags
        tags={o.tags ?? [...many, { tag: 'audio' }]}
        projects={[project('audio', 'Audio')]}
        chosen={o.chosen}
        onTag={onTag}
      />
    </MantineProvider>
  )
const names = (group: string) =>
  within(screen.getByRole('group', { name: group }))
    .getAllByRole('button')
    .map((b) => b.textContent)

beforeEach(() => {
  onTag.mockReset()
  // room for all
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2000)
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the tags of the start screen', () => {
  it('stand under the projects, the most used in the order of the alphabet', () => {
    show()
    expect(names('Projects')).toEqual(['Everything', 'Audio1'])
    const line = names('Tags')
    expect(line).toHaveLength(21)
    expect(line.slice(0, 4)).toEqual(['#ai', '#home', '#t1', '#t2'])
    // 20 tags of 24
    expect(line.slice(-4)).toEqual(['#t16', '#work', '#zim', 'All tags24'])
  })
  it('unfold, and fold by the same button or when one is chosen', () => {
    show()
    const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
    press(/^All tags/)
    expect(names('Tags')).toHaveLength(25)
    expect(names('Tags').slice(-3)).toEqual(['#work', '#zim', 'Fold'])
    press('Fold')
    expect(names('Tags')).toHaveLength(21)
    press(/^All tags/)
    press('#t20')
    expect(onTag).toHaveBeenCalledWith('t20')
    expect(names('Tags')).toHaveLength(21)
  })
  it('have the chosen one in sight, also a rare one', () => {
    show({ chosen: 't20' })
    expect(names('Tags')).toContain('#t20')
    expect(names('Tags')).toHaveLength(21)
    fireEvent.click(screen.getByRole('button', { name: '#t20' }))
    expect(onTag).toHaveBeenCalledWith(undefined)
  })
  it('give the places of a narrow line to the chosen and the most used', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(50)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(220)
    // 4 chips of 50 and 3 gaps of 4: 212
    show({ chosen: 't20' })
    expect(names('Tags')).toEqual(['#ai', '#t20', '#work', '#zim', 'All tags24'])
  })
  it('have no line of their own when there are none', () => {
    show({ tags: [{ tag: 'audio' }] })
    expect(screen.queryByRole('group', { name: 'Tags' })).toBeNull()
  })
})
