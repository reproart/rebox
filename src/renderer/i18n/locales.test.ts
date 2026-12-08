import { describe, expect, it } from 'vitest'
import en from './locales/en/translation.json'
import ru from './locales/ru/translation.json'

// English and Russian are the two maintained languages: a key added to one must exist in the other
const enMap = en as Record<string, string>
const ruMap = ru as Record<string, string>

const placeholders = (s: string) => [...s.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)].map((m) => m[1]).sort()
const tags = (s: string) => [...s.matchAll(/<\/?([A-Za-z][\w]*)\s*\/?>/g)].map((m) => m[1]).sort()

describe('en/ru translations', () => {
  it('have the same keys', () => {
    const missingInRu = Object.keys(enMap).filter((k) => !(k in ruMap))
    const missingInEn = Object.keys(ruMap).filter((k) => !(k in enMap))
    expect({ missingInRu, missingInEn }).toEqual({ missingInRu: [], missingInEn: [] })
  })

  it('have no empty Russian text', () => {
    expect(Object.keys(ruMap).filter((k) => ruMap[k].trim() === '')).toEqual([])
  })

  it('keep the same {{placeholders}} and <tags> in both languages', () => {
    const broken = Object.keys(enMap).filter((k) => {
      if (!(k in ruMap)) return false
      return (
        placeholders(enMap[k]).join() !== placeholders(ruMap[k]).join() ||
        tags(enMap[k]).join() !== tags(ruMap[k]).join()
      )
    })
    expect(broken).toEqual([])
  })
})
