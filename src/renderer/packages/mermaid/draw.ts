import type { Mermaid } from 'mermaid'
import { mended, readableColours } from './repair'
import { type DiagramTheme, diagramConfig } from './theme'

// Mermaid has one configuration for all: two diagrams at a time would be drawn with that of the later one
let turn: Promise<unknown> = Promise.resolve()

/** The SVG of a diagram in the colours of the app; a text that Mermaid refuses is mended once and tried again */
export function drawDiagram(
  mermaid: Pick<Mermaid, 'initialize' | 'render'>,
  source: string,
  theme: DiagramTheme
): Promise<string> {
  const draw = async () => {
    mermaid.initialize(diagramConfig(theme, source))
    const render = async (text: string) =>
      (await mermaid.render(`mermaidtmp${Math.random().toString(36).substring(2, 15)}`, text)).svg
    const text = readableColours(source)
    try {
      return await render(text)
    } catch (error) {
      const other = mended(text)
      if (!other) throw error
      return await render(other)
    }
  }
  const mine = turn.then(draw)
  turn = mine.catch(() => undefined)
  return mine
}
