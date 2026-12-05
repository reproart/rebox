import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

/**
 * Tool arguments that a model gets slightly wrong must not be dropped in silence. The MCP SDK
 * validates arguments with a zod object that strips keys it does not know, so `lineOffset: 141`
 * for a parameter named `offset` was thrown away and the file was read from its first line, with
 * nothing to tell the model. `registerStrictTool` registers a tool so that
 *   - the usual other names for a parameter are taken for it (lineOffset, startLine → offset), and
 *   - any other unknown parameter makes the call fail with a message that lists the real ones, so
 *     the model corrects itself; the tool is not run.
 */

/** Other names models use, by the parameter they mean. Used only when the tool has that parameter. */
export const PARAMETER_ALIASES: Record<string, string[]> = {
  offset: [
    'lineOffset',
    'line_offset',
    'startLine',
    'start_line',
    'lineStart',
    'line_start',
    'start',
    'from',
    'fromLine',
    'from_line',
  ],
  limit: ['maxLines', 'max_lines', 'numLines', 'num_lines', 'lineLimit', 'line_limit', 'lines', 'count', 'length'],
  path: ['file_path', 'filepath', 'filePath', 'file', 'filename', 'fileName'],
  query: ['q', 'search', 'text'],
}

type Args = Record<string, unknown>

/** Renames known aliases to the real parameters; returns what is left over that the tool does not have. */
export function normalizeArgs(args: Args, parameters: string[]): { args: Args; unknown: string[] } {
  const known = new Set(parameters)
  const out: Args = {}
  const unknown: string[] = []
  for (const [key, value] of Object.entries(args ?? {})) {
    if (known.has(key)) {
      out[key] = value
      continue
    }
    const canonical = Object.entries(PARAMETER_ALIASES).find(
      ([name, aliases]) => known.has(name) && aliases.includes(key)
    )?.[0]
    if (canonical && !(canonical in (args ?? {}))) out[canonical] = value
    else unknown.push(key)
  }
  return { args: out, unknown }
}

export function unknownParametersMessage(tool: string, unknown: string[], parameters: string[]): string {
  const names = unknown.map((u) => `"${u}"`).join(', ')
  return `The call to ${tool} was not run: unknown parameter${unknown.length > 1 ? 's' : ''} ${names}. Parameters of ${tool}: ${parameters.length ? parameters.join(', ') : '(none)'}. Call it again with these names.`
}

// biome-ignore lint/suspicious/noExplicitAny: the SDK's callback types depend on the shape of each tool
type Handler = (args: any, extra: any) => any

/** `server.registerTool` with the checks above. `config.inputSchema` is a zod raw shape, as for registerTool. */
export function registerStrictTool(
  server: McpServer,
  name: string,
  // biome-ignore lint/suspicious/noExplicitAny: same as registerTool's own config
  config: { inputSchema?: z.ZodRawShape; [key: string]: any },
  handler: Handler
): void {
  const shape = config.inputSchema ?? {}
  const parameters = Object.keys(shape)
  // a loose object keeps the keys it does not know, so that they can be reported instead of vanishing
  // biome-ignore lint/suspicious/noExplicitAny: registerTool's overloads cannot take a computed config type
  ;(server as any).registerTool(
    name,
    { ...config, inputSchema: z.looseObject(shape) },
    (args: Args, extra: unknown) => {
      const { args: clean, unknown } = normalizeArgs(args, parameters)
      if (unknown.length > 0) {
        return { isError: true, content: [{ type: 'text', text: unknownParametersMessage(name, unknown, parameters) }] }
      }
      return handler(clean, extra)
    }
  )
}
