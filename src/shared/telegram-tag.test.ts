import { describe, expect, it } from 'vitest'
import { chatHasTelegram, isTelegramMessage, nameForTags, parseTelegramTag } from './telegram-tag'
import { type Message, createMessage } from './types'

const user = (over: Partial<Message> = {}): Message => ({ ...createMessage('user', 'q'), ...over })
const answer = (over: Partial<Message> = {}): Message => ({ ...createMessage('assistant', 'a'), ...over })
const fromTelegram = { restricted: true }

describe('isTelegramMessage', () => {
  it('is a message from Telegram, an answer that was sent there, and the answer that follows a message from Telegram', () => {
    expect(isTelegramMessage(user({ telegram: fromTelegram }))).toBe(true)
    expect(isTelegramMessage(answer({ sentToTelegram: true }))).toBe(true)
    expect(isTelegramMessage(answer(), user({ telegram: fromTelegram }))).toBe(true)
  })

  it('is not a message typed on the computer, nor its answer, nor a user message after one from Telegram', () => {
    expect(isTelegramMessage(user())).toBe(false)
    expect(isTelegramMessage(answer(), user())).toBe(false)
    expect(isTelegramMessage(user(), user({ telegram: fromTelegram }))).toBe(false)
    expect(isTelegramMessage(answer())).toBe(false)
  })
})

describe('chatHasTelegram', () => {
  it('looks in every chapter of the chat', () => {
    expect(chatHasTelegram({ messages: [user(), answer()] })).toBe(false)
    expect(
      chatHasTelegram({ messages: [user(), answer()], threads: [{ messages: [answer({ sentToTelegram: true })] }] })
    ).toBe(true)
    expect(chatHasTelegram({})).toBe(false)
  })
})

describe('parseTelegramTag', () => {
  it('takes #telegram out of the words of a search', () => {
    expect(parseTelegramTag('#telegram modbus rtu')).toEqual({ text: 'modbus rtu', telegram: true })
    expect(parseTelegramTag('modbus #Telegram')).toEqual({ text: 'modbus', telegram: true })
    expect(parseTelegramTag('#telegram')).toEqual({ text: '', telegram: true })
  })

  it('leaves a search without the tag, and words that only contain it, as they are', () => {
    expect(parseTelegramTag('modbus rtu')).toEqual({ text: 'modbus rtu', telegram: false })
    expect(parseTelegramTag('#telegrams and x#telegram')).toEqual({
      text: '#telegrams and x#telegram',
      telegram: false,
    })
  })
})

describe('nameForTags', () => {
  it('adds the tag after the name of a chat that has Telegram messages, and nothing otherwise', () => {
    expect(nameForTags({ name: 'Work #plans', hasTelegram: true })).toBe('Work #plans #telegram')
    expect(nameForTags({ name: 'Work #plans' })).toBe('Work #plans')
  })
})
