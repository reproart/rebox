/**
 * What the model is told about the visual means the app can show in an answer: tables, diagrams, pictures. A
 * chat that is mostly text does not need them, and a model that is not told never uses them, so the hint says
 * when they help and, as firmly, when they do not. It goes into the newest message's per-request block like the
 * working rules (see tail-context.ts), so the system prompt and the prompt cache are not disturbed.
 *
 * The part about pictures is there only when the chat has a source of pictures: a tool that reads web pages
 * (their pictures are listed in what it returns) or an offline library.
 */

const FORMS = `## Visual aids
The app shows Markdown tables, \`\`\`mermaid diagrams, \`\`\`svg blocks, LaTeX formulas and HTML artifacts. Use one only when it makes the answer clearer, never as decoration, and not in a short or conversational answer; explain in words as well, the picture supports the text:
- a table: several things compared by several features, or data in rows and columns;
- a mermaid diagram: a process, a sequence of steps or messages, a hierarchy, a timeline;
- an svg block: a small scheme a diagram cannot express.`

const PICTURES_ZIM = `- A library article lists its pictures as [picture: caption | rebox-zim://…]. Show one with ![caption](rebox-zim://…), the address exactly as listed.`

const PICTURES_WEB = `- A page you read lists its pictures as ![caption](https://…). Show one the same way, with the address exactly as it stands there; never write or guess an address you did not get from a tool result.`

const PICTURES_RULES = `## Pictures
${'{sources}'}
- Only when words cannot show it (a diagram, a map, an anatomy plate, a device, an appearance): on its own line after its paragraph, the caption says what to look at. At most 3, no decoration, none already shown in this chat.`

export interface VisualHintsInput {
  toolNames: string[]
  /** may pictures from the web be shown (the setting) */
  webPictures: boolean
}

/** The hint that fits this request; '' when there is nothing to say */
export function composeVisualHints({ toolNames, webPictures }: VisualHintsInput): string {
  const zim = toolNames.some((n) => n.startsWith('zim_'))
  const web = webPictures && toolNames.includes('parse_link')
  const sources = [zim ? PICTURES_ZIM : '', web ? PICTURES_WEB : ''].filter(Boolean)
  const sections = [FORMS]
  if (sources.length > 0) sections.push(PICTURES_RULES.replace('{sources}', sources.join('\n')))
  return sections.join('\n\n')
}
