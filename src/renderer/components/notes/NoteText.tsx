import { KnownImagesProvider } from '@/components/AnswerImage'
import Markdown, { BlockCodeCollapsedStateProvider } from '@/components/Markdown'

/** No picture address is known to a note: one from the web is shown as its caption, as in any text that came from a model */
const knownNothing = () => new Set<string>()

/** A note's Markdown as it is drawn in the list and in the editor's preview */
export function NoteText(props: {
  id: string
  text: string
  onBlockLines?: (lines: number[]) => void
  /** ticks or clears the box on this line of the text */
  onToggleTask?: (line: number) => void
  /** a click on a link inside the app (`#…`) */
  onInternalLink?: (href: string) => void
}) {
  return (
    <KnownImagesProvider known={knownNothing}>
      <BlockCodeCollapsedStateProvider>
        <div className="msg-content break-words">
          <Markdown
            uniqueId={`note-${props.id}`}
            onBlockLines={props.onBlockLines}
            onToggleTask={props.onToggleTask}
            onInternalLink={props.onInternalLink}
          >
            {props.text}
          </Markdown>
        </div>
      </BlockCodeCollapsedStateProvider>
    </KnownImagesProvider>
  )
}
