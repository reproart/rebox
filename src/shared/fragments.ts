import { excerpt, noteTitle } from './home'
import { extractTags, tokenizeName, withoutTrailingTagLine } from './tags'

/**
 * The notes kept in the app are called Fragments on the screen: one thing that can be a note, a prompt or a to-do list.
 * There is no field for it, the text says which: the tag #prompt makes a prompt, lines like `- [ ] buy tiles` a to-do
 * list, and the rest are notes. So a file of the notes folder is the same in any other app. (In the code, the storage
 * and the names of the model's tools they stay "notes": models are trained on `search_notes`, and old backups hold it.)
 */

export type FragmentKind = 'note' | 'prompt' | 'todo'

/** The tag, in the two languages the app is kept in */
export const PROMPT_TAGS = ['prompt', 'промпт']

/** `- [ ] text`, `* [x] text`, `1. [ ] text`, also in a quote */
const TASK_LINE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\](?=\s))/

/** The lines of a text that are not inside a code fence, with their numbers from 0 */
function* proseLines(text: string): Generator<[number, string]> {
  let fence: string | null = null
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    if (mark) fence = mark
    else yield [i, lines[i]]
  }
}

/** How many things there are to do, and how many are done */
export function countTasks(text: string): { total: number; done: number } {
  let total = 0
  let done = 0
  for (const [, line] of proseLines(text)) {
    const mark = TASK_LINE.exec(line)?.[2]
    if (mark === undefined) continue
    total++
    if (mark !== ' ') done++
  }
  return { total, done }
}

export function isPrompt(tags: string[]): boolean {
  return tags.some((t) => PROMPT_TAGS.includes(t))
}

export function fragmentKind(text: string): FragmentKind {
  if (isPrompt(extractTags(text))) return 'prompt'
  return countTasks(text).total > 0 ? 'todo' : 'note'
}

/**
 * The text with the box on this line (from 1, as Markdown counts them) ticked or cleared; null when there is no box on
 * it, which means that the text is not the one that was drawn.
 */
export function toggleTaskLine(text: string, line: number): string | null {
  const lines = text.split('\n')
  const old = lines[line - 1]
  if (old === undefined || !TASK_LINE.test(old)) return null
  lines[line - 1] = old.replace(TASK_LINE, (_, before, mark, after) => `${before}${mark === ' ' ? 'x' : ' '}${after}`)
  return lines.join('\n')
}

/** What of a prompt goes into the input: without its tags and without the heading that only names it */
export function promptText(text: string): string {
  const body = withoutTrailingTagLine(text)
    .split('\n')
    .map((line) =>
      extractTags(line).some((t) => PROMPT_TAGS.includes(t))
        ? tokenizeName(line)
            .filter((x) => x.type !== 'tag' || !PROMPT_TAGS.includes(x.tag))
            .map((x) => x.value)
            .join('')
            .trimEnd()
        : line
    )
    .join('\n')
    .trim()
  const rest = body.replace(/^#{1,6}\s+.*(\n+|$)/, '').trim()
  return rest || body.replace(/^#{1,6}\s+/, '')
}

export interface Prompt {
  id: string
  name: string
  /** the start of what is put into the input */
  detail: string
  /** the whole text; absent for a file whose text was not read yet */
  text?: string
}

export function promptOf(id: string, text: string, name = noteTitle(text)): Prompt {
  return { id, name, detail: excerpt(promptText(text), 160), text }
}

/** The prompts that fit what was typed after `/`: names that start with it first, then those that contain it */
export function filterPrompts(prompts: Prompt[], query: string, max = 8): Prompt[] {
  const q = query.trim().toLocaleLowerCase()
  const name = (p: Prompt) => p.name.toLocaleLowerCase()
  const starts = prompts.filter((p) => name(p).startsWith(q))
  return [...starts, ...prompts.filter((p) => !starts.includes(p) && name(p).includes(q))].slice(0, max)
}
