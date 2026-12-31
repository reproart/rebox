import type { Message } from './types'

/**
 * Which groups of tools a request offers, by a name the model can be told. A model takes what it said or did earlier in
 * the conversation for true: with the files switched off it goes on listing them, or calls them. So the names are kept
 * with each answer, and what was there before and is off now is said in the newest message.
 */

const OWN: Record<string, string> = {
  web_search: 'web search',
  query_knowledge_base: 'knowledge base',
  draw_picture: 'picture drawing',
}

/** "files" for mcp__files__read_file; the other tools of the app have no switch worth telling about */
export function toolServers(toolNames: string[]): string[] {
  const names = toolNames.flatMap((n) => /^mcp__(.+?)__/.exec(n)?.[1] ?? OWN[n] ?? [])
  return [...new Set(names)]
}

/** Those the messages before had, or used, and this request does not have */
export function switchedOff(before: Message[], now: string[]): string[] {
  const had = before.flatMap((m) => [
    ...(m.seen?.servers ?? []),
    ...toolServers((m.contentParts ?? []).flatMap((p) => (p.type === 'tool-call' ? [p.toolName] : []))),
  ])
  return [...new Set(had)].filter((s) => !now.includes(s))
}
