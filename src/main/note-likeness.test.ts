// @vitest-environment node
import { expect, it } from 'vitest'
import { alikeNotes, meanVector } from './note-likeness'

const unit = (...v: number[]) => meanVector([Float32Array.from(v)])
const note = (id: string, vec: Float32Array, words = '') => ({
  id,
  vec,
  words: () =>
    new Map(
      words
        .split(' ')
        .filter(Boolean)
        .map((w) => [w, 1])
    ),
})
const counts = (notes: ReturnType<typeof note>[]) => {
  const df = new Map<string, number>()
  for (const n of notes) for (const w of n.words().keys()) df.set(w, (df.get(w) ?? 0) + 1)
  return df
}
const alike = (id: string, notes: ReturnType<typeof note>[]) =>
  alikeNotes(notes.find((n) => n.id === id) as (typeof notes)[0], notes, counts(notes), new Map(), 5).map((n) => n.id)

it('takes only a clear likeness among a few notes', () => {
  const notes = [note('a', unit(1, 0)), note('b', unit(1, 0.5)), note('c', unit(0.3, 1))]
  expect(alike('a', notes)[0]).toBe('b')
})

it('does not take the notes of one language for alike beside a larger other one', () => {
  // the first axis is the language: the small group is close to itself whatever it says
  const many = Array.from({ length: 40 }, (_, i) => note(`en${i}`, unit(-1, Math.sin(i), Math.cos(i), 0.5)))
  const few = Array.from({ length: 24 }, (_, i) => note(`ru${i}`, unit(1, Math.sin(i), Math.cos(i), -0.5)))
  const soup = note('soup', unit(1, 0, 0, 2))
  const stew = note('stew', unit(1, 0.1, 0, 2))
  const notes = [...many, ...few, soup, stew]
  expect(alike('soup', notes)).toEqual(['stew'])
})

it('puts the note with the same rare words first', () => {
  const rest = Array.from({ length: 30 }, (_, i) => note(`n${i}`, unit(1, Math.sin(i) * 0.6, Math.cos(i) * 0.6), 'day'))
  const notes = [
    ...rest,
    note('a', unit(1, 0.1, 0.1), 'day zigbee mosquitto'),
    note('c', unit(1, 0.1, 0.1), 'day bread'),
    note('b', unit(1, 0.1, 0.1), 'day zigbee mosquitto'),
  ]
  expect(alike('a', notes)[0]).toBe('b')
})
