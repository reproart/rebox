import { describe, expect, it } from 'vitest'
import type { Message } from './types'
import { asksForSomethingFresh, NEED_WEB_SEARCH_TOOL, offersWebSearch } from './web-offer'

const now = new Date(2026, 11, 31)
const user = (text: string, over: Partial<Message> = {}): Message => ({
  id: 'u',
  role: 'user',
  contentParts: [{ type: 'text', text }],
  ...over,
})
const answer = (tools: string[] = [], over: Partial<Message> = {}): Message => ({
  id: 'a',
  role: 'assistant',
  contentParts: [
    ...tools.map((toolName) => ({
      type: 'tool-call' as const,
      state: 'result' as const,
      toolCallId: toolName,
      toolName,
      args: {},
      result: 'ok',
    })),
    { type: 'text', text: 'answer' },
  ],
  ...over,
})

describe('asksForSomethingFresh', () => {
  it.each([
    'Какие новости про Orbit DB?',
    'какая погода в Берлине',
    'Курс доллара',
    'Какая последняя версия Electron?',
    'Сколько стоит подписка?',
    'Кто выиграл матч?',
    'What is the latest version of Node?',
    'weather in Paris',
    'Who won the election?',
    'Что изменилось в налогах в 2026?',
  ])('yes: %s', (text) => expect(asksForSomethingFresh(text, now)).toBe(true))

  it.each([
    'Привет',
    'Как дела сегодня?',
    'Напиши функцию сортировки',
    'Объясни теорему Пифагора',
    'Составь план на 2026 год',
    'Когда закончилась война 1812 года?',
    'What is a monad?',
    'Fix the current version check in this code',
    `Переведи: ${'новости дня, погода и курс доллара. '.repeat(20)}`,
  ])('no: %s', (text) => expect(asksForSomethingFresh(text, now)).toBe(false))
})

describe('offersWebSearch', () => {
  it('when the model asked for it, whatever the question', () => {
    expect(offersWebSearch(answer([NEED_WEB_SEARCH_TOOL]), user('Привет'), now)).toBe(true)
  })

  it('when the question is about something fresh and the model said nothing', () => {
    expect(offersWebSearch(answer(), user('Какие новости?'), now)).toBe(true)
    expect(offersWebSearch(answer(), user('Привет'), now)).toBe(false)
  })

  it('not when the answer searched, is not finished, or failed', () => {
    expect(offersWebSearch(answer(['web_search', NEED_WEB_SEARCH_TOOL]), user('Какие новости?'), now)).toBe(false)
    expect(offersWebSearch(answer([], { generating: true }), user('Какие новости?'), now)).toBe(false)
    expect(offersWebSearch(answer([], { error: 'x' }), user('Какие новости?'), now)).toBe(false)
  })

  it('not for a message nobody watches, nor against the profile of a copilot called for it', () => {
    expect(offersWebSearch(answer(), user('Какие новости?', { api: { restricted: true } }), now)).toBe(false)
    const call = { name: 'c', prompt: '', profile: { webBrowsing: false } } as never
    expect(offersWebSearch(answer(), user('Какие новости?', { copilotCall: call }), now)).toBe(false)
  })

  it('not by its words when the question is about an attached file', () => {
    const files = [{ id: 'f', name: 'a.txt', fileType: 'text/plain' }]
    expect(offersWebSearch(answer(), user('Какие новости в файле?', { files }), now)).toBe(false)
  })
})
