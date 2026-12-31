import { describe, expect, it } from 'vitest'
import {
  findInTexts,
  hasTagsBeginning,
  lineAround,
  markedParts,
  parseQuery,
  plainLine,
  rankTexts,
  withoutAddresses,
} from './search'

const NOW = Date.UTC(2026, 11, 31)
const DAY = 24 * 60 * 60 * 1000
const rank = (texts: string[], words: string, daysAgo: number[] = []) =>
  rankTexts(texts, words, (i) => NOW - (daysAgo[i] ?? 0) * DAY, NOW).map((r) => r.index)
const hits = (text: string, words: string) =>
  markedParts(text, words)
    .filter((p) => p.hit)
    .map((p) => p.text)

describe('what was typed', () => {
  const known = (start: string) => ['ремонт', 'work'].some((t) => t.startsWith(start))
  it('has words and tags, a tag also while it is being typed', () => {
    expect(parseQuery('плитка #ремонт  ванная', known)).toEqual({ words: 'плитка ванная', tags: ['ремонт'] })
    expect(parseQuery('#Рем', known)).toEqual({ words: '', tags: ['рем'] })
    expect(parseQuery('#р плитка', known)).toEqual({ words: 'плитка', tags: ['р'] })
  })
  it('keeps as a word what nothing is tagged with', () => {
    expect(parseQuery('color #fff', known)).toEqual({ words: 'color #fff', tags: [] })
    expect(parseQuery('C# and #1', known)).toEqual({ words: 'C# and #1', tags: [] })
  })
  it('finds names by the beginnings of tags', () => {
    expect(hasTagsBeginning('Смета #ремонт #2026дом', ['рем'])).toBe(true)
    expect(hasTagsBeginning('Смета #ремонт', ['рем', 'work'])).toBe(false)
    expect(hasTagsBeginning('Смета', [])).toBe(true)
  })
})

describe('ranking', () => {
  it('finds the forms of a word, and "е" for "ё"', () => {
    const texts = ['взять матовую плитку', 'Счёт за электрику', 'рецепт хлеба']
    expect(rank(texts, 'плитка')).toEqual([0])
    expect(rank(texts, 'счет')).toEqual([1])
    expect(rank(texts, 'хлеб')).toEqual([2])
  })
  it('puts texts with all the words first, and drops one common word of several', () => {
    const texts = ['плитка на кухню', 'плитка для ванной', 'ванная', 'дверь']
    expect(rank(texts, 'плитка ванная')).toEqual([1])
  })
  it('puts the words as typed before the newer', () => {
    expect(rank(['тёплый и сухой пол', 'тёплый пол'], 'тёплый пол', [0, 300])).toEqual([1, 0])
  })
  it('puts the newer of equals first', () => {
    expect(rank(['плитка', 'плитка', 'плитка'], 'плитка', [200, 1, 30])).toEqual([1, 2, 0])
  })
  it('finds signs, a part of a word when no word begins so, and writing without spaces', () => {
    expect(rank(['call foo.bar(1)', 'foo and bar'], 'foo.bar(')).toEqual([0, 1])
    expect(rank(['большой пакетик', 'коробка'], 'кетик')).toEqual([0])
    expect(rank(['скот на лугу', 'кот на окне'], 'кот')).toEqual([1])
    expect(rank(['我喜欢北京烤鸭', '上海'], '北京')).toEqual([0])
    expect(rank(['a + b'], '+')).toEqual([0])
  })
  it('finds nothing for nothing', () => {
    expect(rank(['a'], '  ')).toEqual([])
  })
})

describe('the line of a result', () => {
  it('marks the whole words that were found', () => {
    expect(hits('Матовую плитку и плитки, не поплитно', 'плитка')).toEqual(['плитку', 'плитки'])
    expect(hits('Tiles and tile', 'tile')).toEqual(['Tiles', 'tile'])
    expect(markedParts('без слов', 'плитка')).toEqual([{ text: 'без слов', hit: false }])
    expect(markedParts('как есть', '')).toEqual([{ text: 'как есть', hit: false }])
  })
  it('is cut around the words', () => {
    const line = lineAround(
      `${'начало текста. '.repeat(30)}Взять **матовую** плитку\nв ванную. ${'конец '.repeat(80)}`,
      'плитка'
    )
    expect(line.startsWith('…')).toBe(true)
    expect(line.endsWith('…')).toBe(true)
    expect(line).toContain('Взять матовую плитку в ванную.')
    expect(line.indexOf('плитку')).toBeLessThan(60)
  })
  it('stands where most of the words are together', () => {
    const line = lineAround(`плитка. ${'слово '.repeat(80)} плитка белая для ванной`, 'плитка ванная')
    expect(line).toContain('белая для ванной')
  })
  it('has no signs of Markdown and no addresses', () => {
    expect(plainLine('## Итог\n- [сайт](https://a.b/c_(d)) и `код`')).toBe('Итог [сайт] и код')
    expect(withoutAddresses('![x](a.png) и (скобки)')).toBe('![x] и (скобки)')
  })
})

describe('finding in one chat', () => {
  const counts = (texts: string[], words: string, at?: number) => findInTexts(texts, words, at)?.counts
  it('counts every form', () => {
    expect(counts(['Какую плитку взять?', 'Плитка: плитки две', 'нет'], 'плитка')).toEqual([1, 2, 0])
  })
  it('takes several words together, else the messages with all of them, else each', () => {
    expect(counts(['матовая плитка', 'плитка и матовая краска'], 'матовая плитка')).toEqual([1, 0])
    expect(counts(['**матовую** плитку'], 'матовая плитка')).toEqual([1])
    expect(counts(['плитка белая матовая', 'плитка'], 'матовая плитка')).toEqual([2, 0])
    expect(counts(['плитка', 'матовая'], 'матовая плитка')).toEqual([1, 1])
  })
  it('has something in the message it was opened for', () => {
    expect(counts(['матовая плитка', 'плитка'], 'матовая плитка', 1)).toEqual([1, 1])
  })
  it('is null when there is nothing', () => {
    expect(findInTexts(['a'], 'плитка')).toBeNull()
    expect(findInTexts(['a'], ' ')).toBeNull()
  })
})
