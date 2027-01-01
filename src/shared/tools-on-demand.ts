import type { Message } from './types'

/**
 * Tools whose descriptions come on request. Providers put the tools of a request in front of everything else, so each
 * tool that is switched on or off in a chat makes them read the whole conversation anew, and every description takes
 * room in the model's attention, used or not. In this mode the front holds the same few tools for the whole chat; what
 * is connected now is a short list at the end of the request (model-calls/toolsets/on-demand.ts), and the parameters
 * come as the result of a call and stay in the history, where the cache reaches them.
 *
 * The chat does not know of it: a call is kept under the real name of the tool, so the cards, the confirmations and the
 * rules for results work as they do, and it takes the form of `call_tool` only in what is sent to the model.
 */

export const CALL_TOOL = 'call_tool'
export const TOOL_HELP = 'tool_help'

/** What is declared in this mode, always all of it and in this order: any change here would be read anew */
export const DECLARED = [TOOL_HELP, CALL_TOOL, 'calculate', 'read_tool_result'] as const
const declared = new Set<string>(DECLARED)

/** A kept call as the model made it; `asText`: where the arguments are asked for as JSON text */
export function mediated(
  call: { toolName: string; args?: unknown; calledAs?: string },
  asText = false
): { toolName: string; input: unknown } {
  const { toolName, args, calledAs } = call
  if (declared.has(toolName)) return { toolName, input: args }
  const given = args ?? {}
  return {
    toolName: CALL_TOOL,
    input: { name: calledAs ?? toolName, arguments: asText ? JSON.stringify(given) : given },
  }
}

/** Arguments may come as JSON text (from Gemini, and from a model that writes them so) */
export function argumentsOf(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? {}
  try {
    return value.trim() ? JSON.parse(value) : {}
  } catch {
    return value
  }
}

/** The tool a call of the model is for, and its arguments; `resolve` gives the full name for a short one */
export function unmediated(
  toolName: string,
  input: unknown,
  resolve: (name: string) => string | undefined = (n) => n
): { toolName: string; args: unknown; calledAs?: string } {
  const call = input as { name?: unknown; arguments?: unknown } | null
  if (toolName !== CALL_TOOL || typeof call?.name !== 'string' || !call.name) return { toolName, args: input }
  const name = resolve(call.name) ?? call.name
  return {
    toolName: name,
    args: argumentsOf(call.arguments),
    ...(name === call.name ? {} : { calledAs: call.name }),
  }
}

const GROUPS: [string, RegExp][] = [
  ['web', /^(web_search|parse_link|need_web_search)$/],
  ['knowledge base', /^(query_knowledge_base|get_files_meta|read_file_chunks|list_files)$/],
  ['reactions', /^reaction_/],
  ['tasks', /^task_/],
  ['artifacts', /^artifact_/],
  ['mqtt', /^mqtt_/],
  ['document maps', /^doc_map_/],
  ['library', /^zim_/],
  ['book', /^(book_|read_book$|search_book$)/],
  ['skills', /^(load_skill|run_skill_script)$/],
  ['earlier conversations', /^(search_chat_history|read_chat_history|search_other_chats|read_other_chat)$/],
  ['notes', /note/],
]

/** "files" for mcp__files__read_file; a tool of no group is one by itself */
export function toolGroup(name: string): string {
  const server = /^mcp__(.+?)__/.exec(name)?.[1]
  return server ?? GROUPS.find(([, test]) => test.test(name))?.[0] ?? name
}

/** The groups whose parameters the model has read, and still has in what it is sent */
export function groupsRead(messages: Message[]): Set<string> {
  const read = new Set<string>()
  for (const m of messages) {
    for (const p of m.contentParts ?? []) {
      if (p.type !== 'tool-call' || p.toolName !== TOOL_HELP || p.state !== 'result') continue
      const group = (p.args as { group?: unknown } | undefined)?.group
      if (typeof group === 'string') read.add(group.trim().toLowerCase())
    }
  }
  return read
}

/**
 * Which way a chat goes. It stays as it began, or the switch itself would be read anew in a long chat: what the chat's
 * own settings say, then how its last answer by this provider was made, then the setting of the app, which is not for
 * models on the user's own computer (small ones do worse with a tool behind a tool).
 */
export function usesToolsOnDemand(o: {
  chat?: boolean
  app?: boolean
  provider?: string
  ownComputer: boolean
  messages: Message[]
}): boolean {
  if (typeof o.chat === 'boolean') return o.chat
  const last = o.messages.findLast((m) => m.role === 'assistant' && !!m.seen && m.aiProvider === o.provider)
  if (last?.seen) return last.seen.onDemand === true
  return o.app === true && !o.ownComputer
}
