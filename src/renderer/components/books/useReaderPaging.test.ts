import { describe, expect, it } from 'vitest'
import { pageMove } from './useReaderPaging'

const metrics = (scrollTop: number) => ({ scrollTop, clientHeight: 1000, scrollHeight: 5000 })

describe('pageMove', () => {
  it('goes a page (nine tenths of the window) forward and back, and never past the ends', () => {
    expect(pageMove(metrics(0), 1)).toEqual({ to: 900 })
    expect(pageMove(metrics(900), 1)).toEqual({ to: 1800 })
    expect(pageMove(metrics(3500), 1)).toEqual({ to: 4000 })
    expect(pageMove(metrics(3500), -1)).toEqual({ to: 2600 })
    expect(pageMove(metrics(500), -1)).toEqual({ to: 0 })
  })

  it('says "end" at the bottom and "start" at the top, so that a book can go on to another chapter', () => {
    expect(pageMove(metrics(4000), 1)).toBe('end')
    expect(pageMove(metrics(3999), 1)).toBe('end')
    expect(pageMove(metrics(0), -1)).toBe('start')
    expect(pageMove(metrics(1), -1)).toBe('start')
  })

  it('has both ends in a text shorter than the window', () => {
    const short = { scrollTop: 0, clientHeight: 1000, scrollHeight: 600 }
    expect(pageMove(short, 1)).toBe('end')
    expect(pageMove(short, -1)).toBe('start')
  })
})
