import { type ReactElement, useEffect, useRef } from 'react'
import markjs from 'mark.js'

export default function Mark(props: { children: string | ReactElement; marks: string[] }) {
  const { children, marks } = props
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) {
      return
    }
    const markInstance = new markjs(ref.current)
    // what is marked so is the window's own words (a heading), not what was found
    markInstance.mark(marks, { exclude: ['.no-mark > [cmdk-group-heading]', '.no-mark-text'] })
  }, [children, ref.current, marks])
  return <div ref={ref}>{children}</div>
}
