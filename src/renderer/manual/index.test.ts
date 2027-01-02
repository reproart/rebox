import { describe, expect, it } from 'vitest'
import { findPage, MANUAL, manualLanguage, searchManual } from './index'

const LANGUAGES = ['en', 'ru'] as const

describe('manual', () => {
  it('has unique page ids and a title and text in both languages', () => {
    expect(new Set(MANUAL.map((p) => p.id)).size).toBe(MANUAL.length)
    for (const page of MANUAL) {
      for (const lang of LANGUAGES) {
        expect(page.title[lang].length, `${page.id} title ${lang}`).toBeGreaterThan(2)
        expect(page.text[lang].length, `${page.id} text ${lang}`).toBeGreaterThan(500)
      }
    }
  })

  it('starts every page with a heading', () => {
    for (const page of MANUAL)
      for (const lang of LANGUAGES) expect(page.text[lang].startsWith('# '), `${page.id} ${lang}`).toBe(true)
  })

  it('links only to pages that exist', () => {
    const ids = new Set(MANUAL.map((p) => p.id))
    for (const page of MANUAL) {
      for (const lang of LANGUAGES) {
        for (const m of page.text[lang].matchAll(/\]\(#([a-z-]+)\)/g)) {
          expect(ids.has(m[1]), `${page.id} (${lang}) links to #${m[1]}`).toBe(true)
        }
      }
    }
  })

  it('has the same structure in both languages (same sections, same links)', () => {
    for (const page of MANUAL) {
      const shape = (lang: 'en' | 'ru') => ({
        sections: (page.text[lang].match(/^## /gm) ?? []).length,
        subsections: (page.text[lang].match(/^### /gm) ?? []).length,
        links: [...page.text[lang].matchAll(/\]\(#([a-z-]+)\)/g)].map((m) => m[1]).sort(),
        tables: (page.text[lang].match(/^\|[ -:|]+\|$/gm) ?? []).length,
      })
      expect(shape('ru'), page.id).toEqual(shape('en'))
    }
  })

  it('does not mention a setting under a name that exists in neither language', async () => {
    const en = (await import('../i18n/locales/en/translation.json')).default as Record<string, string>
    const ru = (await import('../i18n/locales/ru/translation.json')).default as Record<string, string>
    // names the manual gives in bold that are screen labels (checked against the interface strings)
    const labelsEn = [
      'Model Provider',
      'Default Models',
      'Web Search',
      'Knowledge Base',
      'Document Parser',
      'Chat Settings',
      'Keyboard Shortcuts',
      'Working rules',
      'Agent Model',
      'Expert Model',
      'OCR Model',
      'Tool Permissions',
      'Add folder',
      'Allow changes',
      'Update automatically',
      'Watch for changes',
      'Automatic copies of settings',
      'Work and network',
      'If something is wrong',
      'Import and Restore',
      'Export Selected Data',
    ]
    for (const label of labelsEn) {
      expect(en[label], `en: ${label}`).toBeTruthy()
      expect(ru[label], `ru: ${label}`).toBeTruthy()
      expect(
        MANUAL.some((p) => p.text.en.includes(label)),
        `manual (en) names ${label}`
      ).toBe(true)
      expect(
        MANUAL.some((p) => p.text.ru.includes(ru[label])),
        `manual (ru) names ${ru[label]}`
      ).toBe(true)
    }
  })
})

describe('language and search', () => {
  it('shows Russian for a Russian interface and English otherwise', () => {
    expect(manualLanguage('ru')).toBe('ru')
    expect(manualLanguage('ru-RU')).toBe('ru')
    expect(manualLanguage('en')).toBe('en')
    expect(manualLanguage('de')).toBe('en')
    expect(manualLanguage(undefined)).toBe('en')
  })

  it('falls back to the first page for an unknown id', () => {
    expect(findPage('nope').id).toBe(MANUAL[0].id)
    expect(findPage('files').id).toBe('files')
  })

  it('finds pages by words, best first, with a snippet', () => {
    const hits = searchManual('watch for changes', 'en')
    expect(hits[0].id).toBe('knowledge')
    expect(hits[0].snippet.length).toBeGreaterThan(0)
    expect(searchManual('квантовый', 'ru')).toEqual([])
    expect(searchManual('Shell', 'ru').map((h) => h.id)).toContain('shell-docs')
    expect(searchManual('', 'en')).toEqual([])
    expect(searchManual('a', 'en')).toEqual([])
  })

  it('puts a page whose title matches first', () => {
    expect(searchManual('backups', 'en')[0].id).toBe('backup')
  })
})
