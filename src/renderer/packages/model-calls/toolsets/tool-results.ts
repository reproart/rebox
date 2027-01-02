import {
  cutLongText,
  IN_TURN_MAX_CHARS,
  NOT_CUT_TOOLS,
  MAX_LINE_CHARS,
  readableLines,
  readableResult,
  toolResultText,
} from '@shared/context/tool-history'
import { stripToolResultUi } from '@shared/tool-result-ui'
import type { Message, MessageToolCallPart } from '@shared/types'
import { type Tool, type ToolSet, tool } from 'ai'
import { z } from 'zod'

/**
 * Large tool results stay readable. The full result of every tool call is saved in the chat
 * anyway (the message's tool-call part); the model gets only part of it:
 * - in the turn it was produced, a result over IN_TURN_MAX_CHARS comes as its beginning and end;
 * - in later turns a large result is replaced with a note (see shared/context/tool-history.ts).
 * Both carry the call id, and read_tool_result reads any part of the full text or searches it.
 */

const READ_DEFAULT_LINES = 200
const READ_MAX_CHARS = 20_000
const SEARCH_MAX_MATCHES = 50
const MATCH_CHARS = 300
/** Of a long line, this much stands before the text that was found */
const BEFORE_MATCH_CHARS = 100

function aroundMatch(line: string, at: number): string {
  if (line.length <= MATCH_CHARS) return line
  const from = Math.max(0, Math.min(at - BEFORE_MATCH_CHARS, line.length - MATCH_CHARS))
  const to = from + MATCH_CHARS
  return `${from > 0 ? '…' : ''}${line.slice(from, to)}${to < line.length ? '…' : ''}`
}

type ModelOutput =
  | { type: 'text' | 'error-text'; value: string }
  | { type: 'json' | 'error-json'; value: unknown }
  | { type: 'content'; value: { type: string; text?: string }[] }

function outputText(output: ModelOutput): string | null {
  if (output.type === 'text' || output.type === 'error-text') return output.value
  if (output.type === 'content') {
    return output.value.every((p) => p.type === 'text') ? output.value.map((p) => p.text ?? '').join('\n') : null
  }
  try {
    return readableResult(output.value)
  } catch {
    return null
  }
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
    wrapped[name] = NOT_CUT_TOOLS.has(name) ? t : withCut(t, store)
  }

  wrapped.read_tool_result = tool({
    description: 'Read the full result of an earlier tool call by its id.',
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
      const { lines, goesOn } = readableLines(text)
      if (query) {
        const needle = query.toLowerCase()
        const hits: string[] = []
        let total = 0
        lines.forEach((line, i) => {
          // what was looked for may begin at the end of one piece of a long line and go on in the next
          const rest = goesOn[i] ? lines[i + 1].slice(0, needle.length - 1) : ''
          const at = (line + rest).toLowerCase().indexOf(needle)
          if (at < 0) return
          total++
          if (hits.length < SEARCH_MAX_MATCHES) hits.push(`${i + 1}: ${aroundMatch(line + rest, at)}`)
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
      const pieces = goesOn.slice(start - 1, i).some(Boolean)
        ? ` Lines over ${MAX_LINE_CHARS} characters are given in pieces, each counted as a line.`
        : ''
      return `${out.join('\n')}\n\n[Lines ${start}–${i} of ${lines.length}.${pieces}${more}]`
    },
  })

  const description = `

## Large tool results
A very large result is shown cut, and earlier turns' results become a note; both give the call id. Read it, from a line offset or by the lines that contain some text, with read_tool_result instead of running the tool again.`

  return { tools: wrapped, description }
}
