import { stripToolResultUi } from '@shared/tool-result-ui'
import { argumentsOf, CALL_TOOL, DECLARED, TOOL_HELP, toolGroup } from '@shared/tools-on-demand'
import { asSchema, type Tool, type ToolSet, tool } from 'ai'
import { z } from 'zod'

/** The tools behind `call_tool`, and the list of them for the end of the request (see shared/tools-on-demand.ts) */

/** A group is listed with its parameters when they take no more room than this */
const SIGNATURES_MAX_CHARS = 260
/** What the tools of the user's own servers do is said in a few words each, as their names may not tell */
const HINT_MAX_CHARS = 60
const HINTS_MAX_CHARS = 1200
const BUILT_IN = new Set(['files', 'docs', 'shell', 'fetch'])
/** Its result comes in parts, as it works */
const STREAMING = new Set(['delegate_task'])

type Json = Record<string, unknown>
interface Described {
  name: string
  description: string
  schema: Json
}

const shortOf = (name: string) => name.replace(/^mcp__.+?__/, '')

function typeOf(schema: Json | undefined): string | undefined {
  if (!schema) return undefined
  if (Array.isArray(schema.enum)) return schema.enum.map((v) => JSON.stringify(v)).join('|')
  if (schema.type === 'array') {
    const item = typeOf(schema.items as Json | undefined)
    return item ? `${item}[]` : undefined
  }
  return ['string', 'number', 'integer', 'boolean'].includes(String(schema.type)) ? String(schema.type) : undefined
}

/** "web_search(query: string, limit?: integer)"; undefined when it takes more than names and plain types to say */
function signature(t: Described): string | undefined {
  const required = new Set((t.schema.required as string[] | undefined) ?? [])
  const parts: string[] = []
  for (const [name, p] of Object.entries((t.schema.properties as Record<string, Json> | undefined) ?? {})) {
    const type = typeOf(p)
    if (!type) return undefined
    parts.push(`${name}${required.has(name) ? '' : '?'}: ${type}`)
  }
  return `${shortOf(t.name)}(${parts.join(', ')})`
}

const firstWords = (text: string) => {
  const sentence =
    text
      .replace(/\s+/g, ' ')
      .trim()
      .split(/(?<=[.!?]) /)[0] ?? ''
  return sentence.length > HINT_MAX_CHARS ? `${sentence.slice(0, HINT_MAX_CHARS - 1)}…` : sentence
}

async function describe(name: string, t: Tool): Promise<Described> {
  const { $schema: _, ...schema } = ((await asSchema(t.inputSchema as never).jsonSchema) ?? {}) as Json
  return { name, description: t.description ?? '', schema }
}

/** The full name for the one the model gave: a short one is taken when only one tool has it */
export function resolver(names: string[]): (name: string) => string | undefined {
  return (given) => {
    const name = given.trim()
    if (names.includes(name)) return name
    const same = names.filter((n) => shortOf(n) === shortOf(name))
    return same.length === 1 ? same[0] : undefined
  }
}

const isStream = (v: unknown): v is AsyncIterable<unknown> =>
  !!v && typeof (v as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function'

export interface OnDemandTools {
  /** what is declared: the same for the whole chat */
  tools: ToolSet
  /** the list for the end of the request */
  list: string
}

export async function putOnDemand(
  all: ToolSet,
  options: {
    /** groups whose parameters are in the conversation already */
    read: Set<string>
    /** Gemini loses the fields of an object that is not described: it gives the arguments as text */
    argumentsAsText?: boolean
  }
): Promise<OnDemandTools> {
  const behind = Object.fromEntries(
    Object.entries(all).filter(([name]) => !(DECLARED as readonly string[]).includes(name))
  )
  const names = Object.keys(behind)
  const resolve = resolver(names)
  const described = new Map<string, Described>()
  const groups = new Map<string, Described[]>()
  for (const name of names) {
    const d = await describe(name, behind[name])
    described.set(name, d)
    const group = toolGroup(name)
    groups.set(group, [...(groups.get(group) ?? []), d])
  }

  const help = (group: Described[]) =>
    group
      .map((d) => `${d.name}\n${d.description}\nparameters: ${JSON.stringify(d.schema)}`.replace('\n\n', '\n'))
      .join('\n\n')

  const find = (given: string) => {
    const name = resolve(given)
    if (!name) {
      const known =
        names.length > 0 ? `Connected now: ${[...groups.keys()].join(', ')}.` : 'No tools are connected now.'
      throw new Error(`There is no tool "${given}" now: it is switched off, or its name is another one. ${known}`)
    }
    return name
  }

  async function checked(name: string, args: unknown): Promise<unknown> {
    const validate = asSchema(behind[name].inputSchema as never).validate
    const problem = (why: string) =>
      new Error(`The arguments for ${name} do not fit: ${why}\n\n${help([described.get(name) as Described])}`)
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw problem('an object is expected.')
    const missing = ((described.get(name)?.schema.required as string[] | undefined) ?? []).filter((k) => !(k in args))
    if (missing.length > 0) throw problem(`${missing.join(', ')} missing.`)
    // a tool of an MCP server has no check here: the server makes its own
    if (!validate) return args
    const result = await validate(args)
    if (!result.success) throw problem(result.error.message.slice(0, 600))
    return result.value
  }

  const tools: ToolSet = {
    [TOOL_HELP]: tool({
      description:
        'Read the parameters of the tools of a group from the list "Tools on request" at the end of the newest user message. Once for a group is enough: the result stays in the conversation.',
      inputSchema: z.object({ group: z.string().describe('The name of the group, as in the list') }),
      execute: async ({ group }) => {
        const key = group.trim().toLowerCase()
        const found = groups.get(key) ?? groups.get(toolGroup(resolve(group) ?? ''))
        if (!found) throw new Error(`There is no group "${group}" now. Groups: ${[...groups.keys()].join(', ')}.`)
        return help(found)
      },
    }),
    [CALL_TOOL]: {
      ...tool({
        description:
          'Call a tool from the list "Tools on request" at the end of the newest user message. Instructions that name a tool which is not declared to you mean a call through this one.',
        inputSchema: z.object({
          name: z.string().describe('The name of the tool'),
          arguments: options.argumentsAsText
            ? z.string().describe('Its arguments: a JSON object, as text')
            : z.record(z.string(), z.unknown()).describe('Its arguments, as an object'),
        }),
      }),
      execute: (input: { name: string; arguments: unknown }, opts: never) => {
        const name = find(input.name)
        const args = argumentsOf(input.arguments)
        if (STREAMING.has(name))
          return (async function* () {
            const out = behind[name].execute?.((await checked(name, args)) as never, opts)
            if (isStream(out)) yield* out
            else yield await out
          })()
        return checked(name, args).then((value) => behind[name].execute?.(value as never, opts))
      },
      toModelOutput: (o: { toolCallId: string; input: unknown; output: unknown }) => {
        const call = o.input as { name?: string; arguments?: unknown } | undefined
        const name = resolve(call?.name ?? '')
        const own = name ? behind[name].toModelOutput : undefined
        if (own) return own({ ...o, input: argumentsOf(call?.arguments) } as never)
        return typeof o.output === 'string'
          ? { type: 'text', value: o.output }
          : { type: 'json', value: (stripToolResultUi(o.output) ?? null) as never }
      },
    } as Tool,
  }
  for (const name of DECLARED) if (all[name]) tools[name] = all[name]

  let hints = 0
  const lines = [...groups].map(([group, list]) => {
    const server = list[0].name.startsWith('mcp__')
    const title = `- ${group}${server ? ` (full names: ${list[0].name.slice(0, -shortOf(list[0].name).length)}…)` : ''}`
    const signatures = list.map(signature)
    const all = signatures.join(', ')
    if (signatures.every(Boolean) && all.length <= SIGNATURES_MAX_CHARS) return `${title}: ${all}`
    const read = options.read.has(group) ? ' [parameters read above]' : ''
    const named = list.map((d) => {
      const hint = server && !BUILT_IN.has(group) && hints < HINTS_MAX_CHARS ? firstWords(d.description) : ''
      hints += hint.length
      return hint ? `${shortOf(d.name)} – ${hint}` : shortOf(d.name)
    })
    return `${title}${read}: ${named.join(named.some((n) => n.includes(' – ')) ? '; ' : ', ')}`
  })
  const list =
    lines.length > 0
      ? `

## Tools on request
Connected now, and called with ${CALL_TOOL}. This list is the whole truth about them: what is not in it is switched off, whatever was there before. Where the parameters are shown, call at once; for another group read them first with ${TOOL_HELP}, unless they have been read above.
${lines.join('\n')}`
      : ''
  return { tools, list }
}
