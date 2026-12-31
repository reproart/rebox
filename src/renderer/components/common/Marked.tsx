import type { TextPart } from '@shared/search'

/** A text with the words that were looked for marked in it */
export function Marked({ parts }: { parts: TextPart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, in order
          <mark key={i} className="rounded-sm bg-chatbox-background-brand-secondary text-chatbox-tint-primary">
            {p.text}
          </mark>
        ) : (
          p.text
        )
      )}
    </>
  )
}
