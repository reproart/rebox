/**
 * Skills of a copilot: named pieces of instructions the model loads only when a task needs them. The model's
 * request holds just the list (name and a line on what each is for); the text comes with the `load_skill` tool.
 * So a copilot can hold a lot of know-how (a style guide, a checklist, a glossary) without paying for it in every
 * request. A skill here is text only: it runs nothing.
 */

export interface Skill {
  name: string
  /** what it is for and when to use it: this is what the model decides by */
  description: string
  /** the instructions, Markdown */
  content: string
}

export const SKILL_NAME_MAX = 64
export const SKILL_DESCRIPTION_MAX = 400
export const SKILL_CONTENT_MAX = 20_000
export const SKILLS_MAX = 30
export const SKILLS_TOTAL_MAX = 100_000

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g

export function normalizeSkillName(name: string): string {
  return name.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, SKILL_NAME_MAX).trim()
}

/** Skills as they may be kept: names normalized and unique (ignoring case), nothing empty, within the limits */
export function cleanSkills(skills: Skill[] | undefined): Skill[] {
  const seen = new Set<string>()
  const out: Skill[] = []
  let total = 0
  for (const skill of skills ?? []) {
    const name = normalizeSkillName(skill?.name ?? '')
    const content = (skill?.content ?? '').trim().slice(0, SKILL_CONTENT_MAX)
    if (!name || !content || seen.has(name.toLowerCase())) continue
    if (out.length >= SKILLS_MAX || total + content.length > SKILLS_TOTAL_MAX) break
    seen.add(name.toLowerCase())
    total += content.length
    out.push({
      name,
      description: (skill.description ?? '')
        .replace(CONTROL, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SKILL_DESCRIPTION_MAX),
      content,
    })
  }
  return out
}

/**
 * The skills of a chat and of a copilot called for one message, as one list: a skill of the call replaces the
 * chat's skill of the same name.
 */
export function mergeSkills(chat: Skill[] | undefined, call: Skill[] | undefined): Skill[] {
  const byName = new Map<string, Skill>()
  for (const skill of [...(chat ?? []), ...(call ?? [])]) byName.set(skill.name.toLowerCase(), skill)
  return [...byName.values()]
}

/** A skill by the name the model gave (ignoring case and extra spaces) */
export function findSkill(skills: Skill[], name: string): Skill | undefined {
  const wanted = normalizeSkillName(name).toLowerCase()
  return skills.find((s) => s.name.toLowerCase() === wanted)
}

/** What the list of skills costs in every request: names and descriptions, not the texts */
export function skillsListText(skills: Skill[]): string {
  return skills.map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ''}`).join('\n')
}

function unquote(value: string): string {
  const v = value.trim()
  return (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v
}

/** The simple YAML of a SKILL.md header: `key: value`, quoted values, and `>` / `|` blocks */
function parseHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = header.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i])
    if (!m) continue
    let value = m[2]
    if (/^[>|][+-]?$/.test(value.trim())) {
      const block: string[] = []
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === '')) block.push(lines[++i].trim())
      value = block.join(value.trim().startsWith('>') ? ' ' : '\n').trim()
    }
    out[m[1].toLowerCase()] = unquote(value)
  }
  return out
}

/**
 * A skill from a Markdown file. A SKILL.md header (`---` name, description `---`) gives the name and the
 * description; without one the name is the first `#` heading or the file's name, and the description the first
 * paragraph.
 */
export function parseSkillMarkdown(text: string, fileName = ''): Skill | null {
  const source = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  let header: Record<string, string> = {}
  let body = source
  const fm = /^---\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(source)
  if (fm) {
    header = parseHeader(fm[1])
    body = source.slice(fm[0].length)
  }
  body = body.trim()
  if (!body) return null
  const heading = /^#{1,3}\s+(.+)$/m.exec(body)?.[1]
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(md|markdown|txt)$/i, '')
  // SKILL.md is the usual file name inside a skill's folder: it says nothing
  const fromFile = /^skill$/i.test(base) ? '' : base.replace(/[-_]+/g, ' ')
  const name = normalizeSkillName(header.name || heading || fromFile)
  if (!name) return null
  const firstParagraph =
    body
      .split(/\n\s*\n/)
      .map((p) => p.replace(/^#+\s.*$/gm, '').trim())
      .find(Boolean) ?? ''
  const description = (header.description || firstParagraph).replace(/\s+/g, ' ').trim().slice(0, SKILL_DESCRIPTION_MAX)
  return { name, description, content: body.slice(0, SKILL_CONTENT_MAX) }
}
