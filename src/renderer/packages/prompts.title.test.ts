import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { cleanConversationTitle, nameConversation } from './prompts'

const msg = (role: 'user' | 'assistant', text: string): Message => ({
  id: role,
  role,
  contentParts: [{ type: 'text', text }],
})

describe('nameConversation', () => {
  it('asks for a 3–7 word topic title in the user language, with labelled turns', () => {
    const text = (
      nameConversation(
        [msg('user', 'Привет! Почему WireGuard не пускает трафик?'), msg('assistant', 'Проверь AllowedIPs.')],
        'English'
      )[0].contentParts[0] as { text: string }
    ).text
    expect(text).toContain('3 to 7 words')
    expect(text).toContain('language the user writes in (if unclear, use English)')
    expect(text).toContain('User: Привет! Почему WireGuard не пускает трафик?')
    expect(text).toContain('Assistant: Проверь AllowedIPs.')
    expect(text).not.toMatch(/10 characters/)
  })

  it('clips long messages (more of the user, less of the assistant)', () => {
    const text = (
      nameConversation([msg('user', 'u'.repeat(900)), msg('assistant', 'a'.repeat(900))], 'English')[0]
        .contentParts[0] as { text: string }
    ).text
    expect(text).toContain(`User: ${'u'.repeat(500)}…`)
    expect(text).toContain(`Assistant: ${'a'.repeat(300)}…`)
  })
})

describe('cleanConversationTitle', () => {
  it.each([
    ['"Настройка WireGuard"', 'Настройка WireGuard'],
    ['Title: Lua as a query language.', 'Lua as a query language'],
    ['**RTX 5090 vs DGX Spark**', 'RTX 5090 vs DGX Spark'],
    ['<think>\nlet me think\n</think>\n\n«Разбор конфига»\n', 'Разбор конфига'],
    ['# Название: План переезда', 'План переезда'],
    ['<think>unfinished reasoning', ''],
  ])('%j → %j', (raw, expected) => {
    expect(cleanConversationTitle(raw)).toBe(expected)
  })

  it('caps very long titles', () => {
    expect(cleanConversationTitle('x'.repeat(200)).length).toBe(80)
  })
})

describe('tags in a title', () => {
  it('the prompt asks to keep the hashtags the user wrote', () => {
    const text = (
      nameConversation([msg('user', 'Help with the report #work')], 'English')[0].contentParts[0] as { text: string }
    ).text
    expect(text).toContain('keep them unchanged at the end of the title')
  })

  it('stay on the title when it is cut for length: the words give way', () => {
    const long = `${'Очень длинное описание темы разговора '.repeat(4)}#работа #q4`
    const cleaned = cleanConversationTitle(long)
    expect(cleaned.length).toBeLessThanOrEqual(80)
    expect(cleaned.endsWith(' #работа #q4')).toBe(true)
    expect(cleaned).toContain('…')
  })

  it('are not touched when the title is short, and a leading # is still a heading mark', () => {
    expect(cleanConversationTitle('Sales report #work')).toBe('Sales report #work')
    expect(cleanConversationTitle('# Sales report')).toBe('Sales report')
  })
})
