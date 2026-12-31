/**
 * Skills of a copilot: named pieces of instructions the model loads only when a task needs them. The model's
 * request holds just the list (name and a line on what each is for); the text comes with the `load_skill` tool.
 * So a copilot can hold a lot of know-how (a style guide, a checklist, a glossary) without paying for it in every
 * request.
 *
 * A skill may also carry small **scripts**: JavaScript that the model runs with `run_skill_script` instead of writing
 * the code again (a parser, a check, a calculation), so that the result is the same every time. A script runs in the
 * app's isolated sandbox (QuickJS in WebAssembly: no files, no network, no system, a time and memory limit); what
 * goes in is the arguments the script declares, what comes out is its result.
 */

export interface ScriptArg {
  /** how the script reads it: `input.<name>` */
  name: string
  description: string
  type: 'string' | 'number' | 'boolean' | 'json'
  required?: boolean
}

/**
 * Where a script runs. Without a runtime it runs in the isolated sandbox (see above). With one it is a **system
 * script**: a program started on the user's computer with the user's rights, which can read and change files and
 * use the network. A system script never runs without the user's say-so (see src/main/skill-system-script.ts).
 */
export const SCRIPT_RUNTIMES = ['node', 'python', 'shell', 'powershell'] as const
export type ScriptRuntime = (typeof SCRIPT_RUNTIMES)[number]

export interface SkillScript {
  name: string
  /** what it does and when to run it */
  description: string
  args?: ScriptArg[]
  /**
   * Sandbox: JavaScript that reads `input` and ends with an expression or `return`s the result. System script: the
   * program's source (Node.js, Python, shell or PowerShell), which gets the arguments in order and as JSON on stdin.
   */
  code: string
  /** unset: the sandbox */
  runtime?: ScriptRuntime
  /** system scripts only: a new empty folder (default) or the first folder the user shared with the Files tools */
  workdir?: 'temp' | 'folder'
}

export const isSystemScript = (script: SkillScript): boolean => script.runtime !== undefined

export interface Skill {
  name: string
  /** what it is for and when to use it: this is what the model decides by */
  description: string
  /** the instructions, Markdown */
  content: string
  scripts?: SkillScript[]
}

export const SKILL_NAME_MAX = 64
export const SKILL_DESCRIPTION_MAX = 400
export const SKILL_CONTENT_MAX = 20_000
export const SKILLS_MAX = 30
export const SKILLS_TOTAL_MAX = 100_000
export const SCRIPTS_PER_SKILL_MAX = 10
export const SCRIPT_CODE_MAX = 20_000
export const SCRIPT_ARGS_MAX = 8
export const SCRIPT_ARG_TYPES = ['string', 'number', 'boolean', 'json'] as const
const ARG_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
const CONTROL = /[\u0000-\u001f\u007f]/g

export function normalizeSkillName(name: string): string {
  return name.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, SKILL_NAME_MAX).trim()
}

const singleLine = (text: string | undefined, max: number) =>
  (text ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** Scripts as they may be kept: names normalized and unique, argument names that are valid identifiers, nothing empty */
export function cleanScripts(scripts: SkillScript[] | undefined): SkillScript[] {
  const seen = new Set<string>()
  const out: SkillScript[] = []
  for (const script of scripts ?? []) {
    const name = normalizeSkillName(script?.name ?? '')
    const code = (script?.code ?? '').replace(/\r\n?/g, '\n').trim().slice(0, SCRIPT_CODE_MAX)
    if (!name || !code || seen.has(name.toLowerCase()) || out.length >= SCRIPTS_PER_SKILL_MAX) continue
    seen.add(name.toLowerCase())
    const argNames = new Set<string>()
    const args: ScriptArg[] = []
    for (const arg of script.args ?? []) {
      const argName = (arg?.name ?? '').trim()
      if (!ARG_NAME.test(argName) || argNames.has(argName) || args.length >= SCRIPT_ARGS_MAX) continue
      argNames.add(argName)
      args.push({
        name: argName,
        description: singleLine(arg.description, 200),
        type: (SCRIPT_ARG_TYPES as readonly string[]).includes(arg.type) ? arg.type : 'string',
        ...(arg.required ? { required: true } : {}),
      })
    }
    const runtime = (SCRIPT_RUNTIMES as readonly string[]).includes(script.runtime as string)
      ? (script.runtime as ScriptRuntime)
      : undefined
    out.push({
      name,
      description: singleLine(script.description, SKILL_DESCRIPTION_MAX),
      ...(args.length > 0 ? { args } : {}),
      code,
      ...(runtime ? { runtime, ...(script.workdir === 'folder' ? { workdir: 'folder' as const } : {}) } : {}),
    })
  }
  return out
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
    const scripts = cleanScripts(skill.scripts)
    const size = content.length + scripts.reduce((n, sc) => n + sc.code.length, 0)
    if (out.length >= SKILLS_MAX || total + size > SKILLS_TOTAL_MAX) break
    seen.add(name.toLowerCase())
    total += size
    out.push({
      name,
      description: singleLine(skill.description, SKILL_DESCRIPTION_MAX),
      content,
      ...(scripts.length > 0 ? { scripts } : {}),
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
  return skills
    .map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ''}${s.scripts?.length ? ' [has scripts]' : ''}`)
    .join('\n')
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
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]{1,8}$/, '')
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

/** `name(arg, arg?)`: how a script is called, for the model to read */
export function scriptSignature(script: SkillScript): string {
  const args = (script.args ?? []).map((a) => `${a.name}${a.required ? '' : '?'}: ${a.type}`).join(', ')
  return `${script.name}(${args})${script.runtime ? ` [runs on the user's computer: ${script.runtime}]` : ''}`
}

/**
 * The arguments of a system script as a program gets them: in the order they are declared, each as text (JSON
 * as its JSON text, an argument that was not given as an empty string, so that the positions hold), and the same
 * values as one JSON object for stdin. They are passed as separate arguments of the program, never joined into a
 * command line, so a value cannot become a command.
 */
export function scriptCommandInput(
  script: SkillScript,
  input: Record<string, unknown>
): { argv: string[]; stdin: string } {
  const argv = (script.args ?? []).map((a) => {
    const v = input[a.name]
    if (v === undefined || v === null) return ''
    return typeof v === 'string' ? v : JSON.stringify(v)
  })
  return { argv, stdin: JSON.stringify(input) }
}

/** The script of a skill by name (ignoring case and extra spaces) */
export function findScript(skill: Skill, name: string): SkillScript | undefined {
  const wanted = normalizeSkillName(name).toLowerCase()
  return skill.scripts?.find((s) => s.name.toLowerCase() === wanted)
}

/**
 * The input of a script from what the model passed: only the declared arguments, each of its type ("12" for a
 * number is taken as 12). The text of the problem when something is missing or of the wrong type, so that the model
 * can correct it.
 */
export function buildScriptInput(
  script: SkillScript,
  given: Record<string, unknown> | undefined
): { input: Record<string, unknown> } | { error: string } {
  const input: Record<string, unknown> = {}
  const args = script.args ?? []
  const values = given ?? {}
  for (const arg of args) {
    let value = values[arg.name]
    if (value === undefined || value === null || value === '') {
      if (arg.required)
        return { error: `Missing argument "${arg.name}" (${arg.type}). Usage: ${scriptSignature(script)}` }
      continue
    }
    if (arg.type === 'number') {
      value = typeof value === 'string' ? Number(value) : value
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { error: `Argument "${arg.name}" must be a number. Usage: ${scriptSignature(script)}` }
      }
    } else if (arg.type === 'boolean') {
      if (value === 'true') value = true
      else if (value === 'false') value = false
      if (typeof value !== 'boolean') return { error: `Argument "${arg.name}" must be true or false.` }
    } else if (arg.type === 'string') {
      if (typeof value !== 'string') value = typeof value === 'object' ? JSON.stringify(value) : String(value)
    } else if (typeof value === 'string') {
      // json: a JSON text is parsed, so that the script gets the data
      try {
        value = JSON.parse(value)
      } catch {
        return { error: `Argument "${arg.name}" must be valid JSON.` }
      }
    }
    input[arg.name] = value
  }
  return { input }
}
