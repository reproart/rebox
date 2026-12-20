import { describe, expect, it } from 'vitest'
import { datedFileBase, latinFileBase, transliterate } from './latin-name'

describe('transliterate', () => {
  it('writes Russian and Ukrainian in Latin letters', () => {
    expect(transliterate('Щука и ёж, съезд')).toBe('shchuka i yozh, sezd')
    expect(transliterate('Київ, Їжак, Ґанок, Євген')).toBe('kiyiv, yizhak, ganok, yevgen')
  })

  it('takes accents off and spells out special letters', () => {
    expect(transliterate('Café Zürich naïve')).toBe('cafe zurich naive')
    expect(transliterate('Straße Łódź Ærø')).toBe('strasse lodz aero')
  })
})

describe('latinFileBase', () => {
  it('makes lower case words joined with "-"', () => {
    expect(latinFileBase('План ремонта квартиры')).toBe('plan-remonta-kvartiry')
    expect(latinFileBase('How to cook Borscht: step 1')).toBe('how-to-cook-borscht-step-1')
    expect(latinFileBase('  Что такое «Modbus»?!  ')).toBe('chto-takoe-modbus')
  })

  it('drops what cannot be written in Latin, and is empty when nothing is left', () => {
    expect(latinFileBase('北京 trip 2026')).toBe('trip-2026')
    expect(latinFileBase('北京和上海')).toBe('')
    expect(latinFileBase('???')).toBe('')
  })

  it('ends at a word before the limit', () => {
    const name = latinFileBase('очень длинный заголовок ответа который не помещается в имя файла целиком никак', 40)
    expect(name.length).toBeLessThanOrEqual(40)
    expect(name.startsWith('ochen-dlinnyy-zagolovok-otveta')).toBe(true)
    expect(name.endsWith('-')).toBe(false)
    expect(latinFileBase('x'.repeat(100), 20)).toBe('x'.repeat(20))
  })
})

describe('datedFileBase', () => {
  it('names a text with nothing to name it by after the moment', () => {
    expect(datedFileBase('answer', new Date(2026, 11, 21, 14, 5))).toBe('answer-20261221-1405')
  })
})
