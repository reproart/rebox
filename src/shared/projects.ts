import { toggleTaskLine } from './fragments'
import { excerpt } from './home'
import { createMessage, type Message } from './types'
import { extractTags, isTagLine, nameWithoutTags, normalizeTag, tokenizeName } from './tags'

/**
 * A project is not a container and not a setting: it is a tag that has a fragment of its own. The fragment has the tag
 * #project next to the tag it is about, and its text is the project:
 *
 *   # Home
 *   Finish the bathroom by March.
 *   ## Instructions
 *   We measure in centimetres.
 *   ## To do
 *   - [ ] choose the tiles
 *   #project #home
 *
 * All that has the tag #home is in it. So a thing can be in several projects, nothing has to be moved, and a file of
 * the notes folder can be a project as well. The tag gives the model no access to anything: a new chat of the project
 * gets the goal and the instructions, which the user wrote for that.
 */

export const PROJECT_TAGS = ['project', 'проект']
const INSTRUCTIONS = /^(instructions?|указания|инструкци[яи])(?![\p{L}\p{N}])/iu
const TO_DO = /^(to-?\s?do|tasks|дела|список дел)(?![\p{L}\p{N}])/iu
/** What of the instructions a chat gets at most */
export const INSTRUCTIONS_MAX = 8_000

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/

export interface ProjectTask {
  /** the line of the text, from 1 */
  line: number
  text: string
  done: boolean
  /** under another one */
  nested: boolean
}

export interface Project {
  /** what gathers it, without `#` */
  tag: string
  name: string
  goal: string
  instructions: string
  tasks: ProjectTask[]
}

export const isProjectTag = (tag: string) => PROJECT_TAGS.includes(normalizeTag(tag))

/** The project a text is, or null: it needs #project and one more tag; the first of the others is the one */
export function parseProject(text: string): Project | null {
  const tags = extractTags(withoutCode(text))
  const tag = tags.find((t) => !isProjectTag(t))
  if (!tag || !tags.some(isProjectTag)) return null
  let name = ''
  const goal: string[] = []
  const instructions: string[] = []
  const tasks: ProjectTask[] = []
  let part: 'goal' | 'instructions' | 'other' = 'goal'
  let fence = false
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trimEnd()
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      fence = !fence
      if (part === 'instructions') instructions.push(line)
      continue
    }
    if (fence) {
      if (part === 'instructions') instructions.push(line)
      continue
    }
    const heading = HEADING.exec(line)
    // "#home" is a tag, "# Home" a heading; a line of tags belongs to nothing
    if (heading) {
      if (!name && part === 'goal' && goal.length === 0) name = nameWithoutTags(heading[2])
      else part = INSTRUCTIONS.test(heading[2]) ? 'instructions' : 'other'
      continue
    }
    if (isTagLine(line)) continue
    const task = TASK.exec(line)
    if (task && part !== 'instructions') {
      tasks.push({
        line: i + 1,
        text: excerpt(nameWithoutTags(task[2]), 500),
        done: task[1] !== ' ',
        nested: /^\s{2,}|^\t/.test(line),
      })
    } else if (part === 'instructions') instructions.push(line)
    else if (part === 'goal' && line.trim() && tasks.length === 0) goal.push(line)
  }
  return {
    tag,
    name: name || tag.charAt(0).toLocaleUpperCase() + tag.slice(1),
    goal: excerpt(goal.join('\n'), 500),
    instructions: instructions.join('\n').trim(),
    tasks,
  }
}

const withoutCode = (text: string) => text.replace(/```[\s\S]*?(```|$)/g, ' ')

/** The fragment of a new project: headings to fill in, which tell where the goal, the rules and the list go */
export function projectText(tag: string, words: { instructions: string; todo: string; project: string }): string {
  const name = tag.charAt(0).toLocaleUpperCase() + tag.slice(1)
  return `# ${name}\n\n## ${words.instructions}\n\n## ${words.todo}\n\n#${words.project} #${tag}`
}

/** The text with one more thing to do: after the last one of the list, else under its heading, else before the tags */
export function addTask(text: string, what: string): string {
  const task = `- [ ] ${what.replace(/\s+/g, ' ').trim()}`
  const project = parseProject(text)
  const lines = text.replace(/\s+$/, '').split('\n')
  const last = project?.tasks.filter((t) => !t.nested).at(-1)
  if (last) {
    // what is nested under it, or goes on in the next line, stays with it
    let at = last.line
    while (at < lines.length && /^(\s{2,}|\t)\S/.test(lines[at])) at++
    lines.splice(at, 0, task)
    return lines.join('\n')
  }
  const heading = lines.findIndex((l) => TO_DO.test(HEADING.exec(l)?.[2] ?? ''))
  if (heading >= 0) {
    lines.splice(heading + 1, 0, '', task)
    return lines.join('\n')
  }
  let end = lines.length
  while (end > 0 && (isTagLine(lines[end - 1]) || !lines[end - 1].trim())) end--
  lines.splice(end, 0, '', task)
  return lines.join('\n')
}

/** Ticks or clears a task, but only the one that was on the screen: the text may have changed since */
export function toggleProjectTask(text: string, task: ProjectTask): string | null {
  const now = parseProject(text)?.tasks
  const same = now?.find((t) => t.line === task.line && t.text === task.text && t.done === task.done)
  return same ? toggleTaskLine(text, same.line) : null
}

/** Not a project any more: the tag #project goes, the text and the other tags stay */
export function withoutProjectTag(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      extractTags(line).some(isProjectTag)
        ? tokenizeName(line)
            .filter((x) => x.type !== 'tag' || !isProjectTag(x.tag))
            .map((x) => x.value)
            .join('')
            .replace(/ {2,}/g, ' ')
            .trim()
        : line
    )
    .join('\n')
}

/** What a new chat of the project is told, in its system prompt; '' when there is nothing to tell */
export function projectPrompt(project: Pick<Project, 'name' | 'goal' | 'instructions'>): string {
  if (!project.goal && !project.instructions) return ''
  return [
    `## Project: ${project.name}`,
    project.goal ? `Goal: ${project.goal}` : '',
    project.instructions.slice(0, INSTRUCTIONS_MAX),
  ]
    .filter(Boolean)
    .join('\n')
}

/** The messages a chat begins with, with `text` at the end of its system prompt (or as one, when it has none) */
export function withSystemText(messages: Message[], text: string): Message[] {
  if (!text) return messages
  const at = messages.findIndex((m) => m.role === 'system')
  if (at < 0) return [createMessage('system', text), ...messages]
  return messages.map((m, i) =>
    i === at ? { ...m, contentParts: [...(m.contentParts ?? []), { type: 'text' as const, text: `\n${text}` }] } : m
  )
}
