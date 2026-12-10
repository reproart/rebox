import { describe, expect, it } from 'vitest'
import { cleanStarter, fillTemplate, nextField, unresolvedFields } from './starter'

describe('a template for the first message', () => {
  it('puts ready values in and leaves the fields without one to be filled in', () => {
    const fill = fillTemplate('Translate into {{language|English}}:\n\n{{text}}')
    expect(fill.text).toBe('Translate into English:\n\n{{text}}')
    expect(fill.fields).toEqual(['{{text}}'])
    expect(fill.select).toEqual({
      start: 'Translate into English:\n\n'.length,
      end: 'Translate into English:\n\n{{text}}'.length,
    })
  })

  it('has no field to select when everything has a value, or when it has none', () => {
    expect(fillTemplate('Hello {{name|world}}').select).toBeNull()
    expect(fillTemplate('Plain text').fields).toEqual([])
  })

  it('treats spaces inside the braces and an empty default as no default; the same field twice is one', () => {
    const fill = fillTemplate('{{ topic }} and {{topic}} and {{tone|}}')
    expect(fill.text).toBe('{{topic}} and {{topic}} and {{tone}}')
    expect(fill.fields).toEqual(['{{topic}}', '{{tone}}'])
  })

  it('does not touch other braces', () => {
    const fill = fillTemplate('const a = {b: 1}; {{ }} ${x}')
    expect(fill.text).toBe('const a = {b: 1}; {{ }} ${x}')
    expect(fill.fields).toEqual([])
  })

  it('knows which fields are still unfilled', () => {
    expect(unresolvedFields('Translate:\n\n{{text}}', ['{{text}}', '{{tone}}'])).toEqual(['{{text}}'])
    expect(unresolvedFields('Translate:\n\nbonjour', ['{{text}}'])).toEqual([])
  })
})

describe('moving between the fields with Tab', () => {
  const text = 'A {{one}} B {{two}} C {{one}}'
  const fields = ['{{one}}', '{{two}}']

  it('goes to the next field after the cursor and wraps round', () => {
    expect(nextField(text, fields, 0)).toEqual({ start: 2, end: 9 })
    expect(nextField(text, fields, 9)).toEqual({ start: 12, end: 19 })
    expect(nextField(text, fields, 19)).toEqual({ start: 22, end: 29 })
    expect(nextField(text, fields, 29)).toEqual({ start: 2, end: 9 })
  })

  it('goes back with Shift+Tab, wrapping round', () => {
    expect(nextField(text, fields, 22, true)).toEqual({ start: 12, end: 19 })
    expect(nextField(text, fields, 2, true)).toEqual({ start: 22, end: 29 })
  })

  it('finds none when nothing is left', () => {
    expect(nextField('done', fields, 0)).toBeNull()
    expect(nextField(text, [], 0)).toBeNull()
  })
})

describe('keeping a starter', () => {
  it('trims, limits and drops what is empty, and gives nothing for an empty starter', () => {
    expect(cleanStarter(undefined)).toBeUndefined()
    expect(cleanStarter({ greeting: '  ', template: '', actions: [] })).toBeUndefined()
    const out = cleanStarter({
      greeting: ' Hello ',
      template: ' a\r\nb ',
      actions: [
        { label: '  Shorter ', text: ' Make it shorter ' },
        { label: 'Translate', text: 'To Russian', send: true },
        { label: '', text: 'no label' },
        { label: 'no text', text: '  ' },
      ],
    })
    expect(out).toEqual({
      greeting: 'Hello',
      template: 'a\nb',
      actions: [
        { label: 'Shorter', text: 'Make it shorter' },
        { label: 'Translate', text: 'To Russian', send: true },
      ],
    })
  })

  it('keeps at most eight actions', () => {
    const actions = Array.from({ length: 12 }, (_, i) => ({ label: `a${i}`, text: `t${i}` }))
    expect(cleanStarter({ actions })?.actions).toHaveLength(8)
  })
})
