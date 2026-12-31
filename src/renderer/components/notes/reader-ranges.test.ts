// @vitest-environment jsdom
import { findInTexts } from '@shared/search'
import { describe, expect, it } from 'vitest'
import { nearestSentence, rangesOf } from './reader-tools'

const found = (html: string, words: string) => {
  const root = document.createElement('div')
  root.innerHTML = html
  const pattern = findInTexts([root.textContent ?? ''], words)?.pattern
  return pattern ? rangesOf(root, pattern).map((r) => r.toString()) : []
}

describe('rangesOf', () => {
  it('finds the words in the drawn text, also over several nodes', () => {
    expect(found('<p>Матовую плитку и плитки</p>', 'плитка')).toEqual(['плитку', 'плитки'])
    expect(found('<p>взять <b>матовую</b> плитку сразу</p>', 'матовая плитка')).toEqual(['матовую плитку'])
  })
  it('does not take the words of two paragraphs for one', () => {
    expect(found('<p>белая</p><p>плитка</p>', 'плитка')).toEqual(['плитка'])
  })
  it('finds nothing in an empty text', () => {
    expect(rangesOf(document.createElement('div'), /a/g)).toEqual([])
  })
})

describe('nearestSentence', () => {
  const root = document.createElement('div')
  root.innerHTML =
    '<p>The lease runs until August. The rest of the <b>deposit</b> is returned within 10 working days.</p><p>Pets are allowed with a permission.</p>'
  it('is the one that says most of the statement', () => {
    expect(nearestSentence(root, 'You get the deposit back in 10 working days')?.toString()).toContain(
      'returned within 10'
    )
  })
  it('is none when nothing comes near', () => {
    expect(nearestSentence(root, 'Der Vertrag')).toBeUndefined()
    expect(nearestSentence(document.createElement('div'), 'deposit')).toBeUndefined()
  })
})
