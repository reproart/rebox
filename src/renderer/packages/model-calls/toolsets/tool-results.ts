import { stripToolResultUi } from '@shared/tool-result-ui'
import type { Message, MessageToolCallPart } from '@shared/types'
import { type Tool, type ToolSet, tool } from 'ai'
import { z } from 'zod'

/**
 * Large tool results stay readable. The full result of every tool call is saved in the chat
 * anyway (the message's tool-call part); the model gets only part of it:
 * - in the turn it was produced, a result over IN_TURN_MAX_CHARS comes as its beginning and end;
 * - in later turns a large result is replaced with a note (see message-utils.ts).
 * Both carry the call id, and read_tool_result reads any part of the full text or searches it.
 */

/** A result longer than this is cut in the turn it is produced */
export const IN_TURN_MAX_CHARS = 40_000
const HEAD_CHARS = 8_000
const TAIL_CHARS = 16_000
const READ_DEFAULT_LINES = 200
const READ_MAX_CHARS = 20_000
const SEARCH_MAX_MATCHES = 50

/** Tools whose results are already condensed or are themselves reads of stored text */
const NOT_CUT = new Set(['delegate_task', 'ask_expert', 'read_tool_result', 'read_chat_history', 'load_skill'])

type ModelOutput =
  | { type: 'text' | 'error-text'; value: string }
  | { type: 'json' | 'error-json'; value: unknown }
  | { type: 'content'; value: { type: string; text?: string }[] }

/** The text the model would see for a tool result (MCP content parts joined) */
export function toolResultText(result: unknown): string {
  const value = stripToolResultUi(result)
  if (typeof value === 'string') return value
  const content = (value as { content?: unknown } | null)?.content
  if (Array.isArray(content) && content.every((c) => c && typeof c === 'object' && 'type' in c)) {
    const texts = content.filter((c) => c.type === 'text').map((c) => String(c.text ?? ''))
    if (texts.length === content.length) return texts.join('\n')
  }
  try {
    return JSON.stringify(value, null, 2) ?? ''
  } catch {
    return String(value)
  }
}

function outputText(output: ModelOutput): string | null {
  if (output.type === 'text' || output.type === 'error-text') return output.value
  if (output.type === 'content') {
    return output.value.every((p) => p.type === 'text') ? output.value.map((p) => p.text ?? '').join('\n') : null
  }
  try {
    return JSON.stringify(output.value, null, 2) ?? ''
  } catch {
    return null
  }
}

/** Beginning and end of a long text, cut at line breaks, with how to read the rest */
export function cutLongText(text: string, id: string): string {
  const headEnd = Math.max(text.lastIndexOf('\n', HEAD_CHARS), 0) || HEAD_CHARS
  const tailStart = text.indexOf('\n', text.length - TAIL_CHARS) + 1 || text.length - TAIL_CHARS
  const lines = text.split('\n').length
  const firstHidden = text.slice(0, headEnd).split('\n').length + 1
  const lastHidden = lines - text.slice(tailStart).split('\n').length
  return `${text.slice(0, headEnd)}

[… lines ${firstHidden}–${lastHidden} of ${lines} (${text.length} characters in all) are not shown. Read them with read_tool_result(id: "${id}", offset: ${firstHidden}) or search them with read_tool_result(id: "${id}", query: "…") …]

${text.slice(tailStart)}`
}

/**
 * Wraps a tool so a very large result reaches the model cut, and remembers the full text for
 * read_tool_result in this turn (later turns find it in the saved chat).
 */
function withCut(t: Tool, store: Map<string, string>): Tool {
  const original = t.toModelOutput
  return {
    ...t,
    toModelOutput: (options: { toolCallId: string; input: unknown; output: unknown }) => {
      const output = (
        original
          ? original(options as never)
          : typeof options.output === 'string'
            ? { type: 'text', value: options.output }
            : { type: 'json', value: stripToolResultUi(options.output) ?? null }
      ) as ModelOutput
      const text = outputText(output)
      if (text === null || text.length <= IN_TURN_MAX_CHARS) return output as never
      store.set(options.toolCallId, text)
      const cut = cutLongText(text, options.toolCallId)
      return (
        output.type.startsWith('error') ? { type: 'error-text', value: cut } : { type: 'text', value: cut }
      ) as never
    },
  } as Tool
}

function findInHistory(messages: Message[], id: string): MessageToolCallPart | undefined {
  for (const message of messages) {
    for (const part of message.contentParts ?? []) {
      if (part.type === 'tool-call' && part.toolCallId === id) return part
    }
  }
  return undefined
}

/** The tools with large results cut, plus read_tool_result over this turn's and the chat's results */
export function addToolResultReading(tools: ToolSet, history: Message[]): { tools: ToolSet; description: string } {
  const store = new Map<string, string>()
  const wrapped: ToolSet = {}
  for (const [name, t] of Object.entries(tools)) {
    wrapped[name] = NOT_CUT.has(name) ? t : withCut(t, store)
  }

  wrapped.read_tool_result = tool({
    description:
      'Read the full result of an earlier tool call by its id (shown where a result was cut or omitted): lines from an offset, or the lines that contain some text.',
    inputSchema: z.object({
      id: z.string().describe('The tool call id from the note'),
      offset: z.number().int().min(1).optional().describe('First line to read, 1-based'),
      limit: z.number().int().min(1).optional().describe(`How many lines, default ${READ_DEFAULT_LINES}`),
      query: z
        .string()
        .optional()
        .describe('Instead of reading: list the lines containing this text (case-insensitive)'),
    }),
    execute: ({ id, offset, limit, query }: { id: string; offset?: number; limit?: number; query?: string }) => {
      let text = store.get(id)
      if (text === undefined) {
        const part = findInHistory(history, id)
        if (!part) return { error: `No tool result with id ${id} in this chat.` }
        text = toolResultText(part.result)
      }
      const lines = text.split('\n')
      if (query) {
        const needle = query.toLowerCase()
        const hits: string[] = []
        let total = 0
        lines.forEach((line, i) => {
          if (!line.toLowerCase().includes(needle)) return
          total++
          if (hits.length < SEARCH_MAX_MATCHES)
            hits.push(`${i + 1}: ${line.length > 300 ? `${line.slice(0, 300)}…` : line}`)
        })
        if (!total) return `No line contains "${query}" (${lines.length} lines in all).`
        return `${hits.join('\n')}${total > hits.length ? `\n… ${total - hits.length} more matching lines` : ''}`
      }
      const start = Math.max(1, offset ?? 1)
      const end = Math.min(lines.length, start - 1 + (limit ?? READ_DEFAULT_LINES))
      if (start > lines.length) return `The result has ${lines.length} lines; offset ${start} is past the end.`
      const out: string[] = []
      let chars = 0
      let i = start - 1
      for (; i < end; i++) {
        if (chars + lines[i].length > READ_MAX_CHARS && out.length > 0) break
        out.push(lines[i])
        chars += lines[i].length + 1
      }
      const more = i < lines.length ? ` Continue with offset: ${i + 1}.` : ''
      return `${out.join('\n')}\n\n[Lines ${start}–${i} of ${lines.length}.${more}]`
    },
  })

  const description = `

## Large tool results
A very large tool result is shown cut, and results from earlier turns are replaced with a note; both give the call id. Read or search the full result with read_tool_result instead of running the tool again.`

  return { tools: wrapped, description }
}
