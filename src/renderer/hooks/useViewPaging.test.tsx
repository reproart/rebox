// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { turnPage } from '@/components/books/useReaderPaging'
import { useViewPaging } from './useViewPaging'

const scrolls: number[] = []

/** A page 1000 wide whose column of text stands between 200 and 800, in a window 500 high and a text 3000 long */
function Page(props: { dialog?: boolean }) {
  const area = useRef<HTMLDivElement | null>(null)
  const column = useRef<HTMLDivElement | null>(null)
  const paging = useViewPaging({ scroller: () => area.current, column: () => column.current })
  const measure = (el: HTMLDivElement | null, left: number, right: number) => {
    if (el) el.getBoundingClientRect = () => ({ left, right, width: right - left }) as DOMRect
  }
  return (
    <>
      <div
        data-testid="area"
        ref={(el) => {
          area.current = el
          measure(el, 0, 1000)
          if (!el) return
          Object.defineProperty(el, 'clientHeight', { value: 500, configurable: true })
          Object.defineProperty(el, 'clientWidth', { value: 990, configurable: true })
          Object.defineProperty(el, 'scrollHeight', { value: 3000, configurable: true })
          el.scrollTo = ((o: { top: number }) => {
            scrolls.push(o.top)
            el.scrollTop = o.top
          }) as never
        }}
        {...paging}
      >
        <div
          data-testid="column"
          ref={(el) => {
            column.current = el
            measure(el, 200, 800)
          }}
        >
          <button type="button">a button</button>
          <input aria-label="field" />
        </div>
      </div>
      {props.dialog && <div role="dialog">a window</div>}
    </>
  )
}

const click = (x: number, target = screen.getByTestId('area')) => {
  fireEvent.pointerDown(target, { clientX: x })
  fireEvent.click(target, { clientX: x, button: 0, detail: 1 })
}

beforeEach(() => {
  scrolls.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('turning the pages of a view', () => {
  it('moves by a page with the arrows, a second press counting from where the first is going', () => {
    render(<Page />)
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    screen.getByTestId('area').scrollTop = 100 // still gliding
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    expect(scrolls).toEqual([450, 900])
    vi.advanceTimersByTime(600)
    fireEvent.keyDown(document.body, { key: 'ArrowUp' })
    expect(scrolls.at(-1)).toBe(450)
  })

  it('leaves the arrows to a field, to a window over the page and to shortcuts', () => {
    const { rerender } = render(<Page />)
    fireEvent.keyDown(screen.getByLabelText('field'), { key: 'ArrowDown' })
    fireEvent.keyDown(document.body, { key: 'ArrowDown', shiftKey: true })
    fireEvent.keyDown(document.body, { key: 'ArrowDown', metaKey: true })
    rerender(<Page dialog />)
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    expect(scrolls).toEqual([])
  })

  it('a window that is closed but kept in the page, hidden, does not take the arrows', () => {
    render(<Page dialog />)
    screen.getByRole('dialog').checkVisibility = () => false
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    expect(scrolls).toEqual([450])
  })

  it('turns forward on the right field and back on the left, not on the column, a button or the scrollbar', () => {
    render(<Page />)
    click(900)
    expect(scrolls).toEqual([450])
    vi.advanceTimersByTime(600)
    click(100)
    expect(scrolls).toEqual([450, 0])
    scrolls.length = 0
    click(500, screen.getByTestId('column'))
    click(900, screen.getByRole('button'))
    click(995)
    expect(scrolls).toEqual([])
  })

  it('a click that closes a window does not turn the page as well', () => {
    const { rerender } = render(<Page dialog />)
    fireEvent.pointerDown(screen.getByTestId('area'), { clientX: 900 })
    rerender(<Page />)
    fireEvent.click(screen.getByTestId('area'), { clientX: 900, button: 0, detail: 1 })
    expect(scrolls).toEqual([])
  })

  it('says it is past the end only once the text has got there', () => {
    render(<Page />)
    const el = screen.getByTestId('area')
    el.scrollTop = 2400
    expect(turnPage(el, 1)).toBeNull()
    el.scrollTop = 2450 // on the way to 2500
    expect(turnPage(el, 1)).toBeNull()
    el.scrollTop = 2500
    expect(turnPage(el, 1)).toBe('end')
  })
})
