/**
 * Detects provider errors meaning "this model/server does not accept tool definitions".
 * Seen in the wild:
 * - Ollama:     "registry.ollama.ai/library/gemma2:2b does not support tools"
 * - vLLM:       "\"auto\" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set"
 * - OpenRouter: "No endpoints found that support tool use"
 * - misc:       "Function calling is not supported for this model", "tools is not supported"
 */
const TOOLS_UNSUPPORTED_PATTERNS: RegExp[] = [
  /does(?: not|n['’]t) support (?:tools|tool[ _-]?(?:use|calling|calls?|choice)|function[ _-]?call(?:ing|s)?)/i,
  /(?:tools|tool[ _-]?(?:use|calling|calls?|choice)|function[ _-]?call(?:ing|s)?)['"`]? (?:is |are )?(?:not supported|unsupported|not enabled)/i,
  /enable-auto-tool-choice/i,
  /no endpoints found that support tool use/i,
  /unsupported (?:parameter|field|argument)s?:? ['"`]?(?:tools|tool_choice)\b/i,
]

function collectErrorText(err: unknown, depth = 0): string[] {
  if (err == null || depth > 3) return []
  if (typeof err === 'string') return [err]
  if (typeof err !== 'object') return [String(err)]
  const e = err as { message?: unknown; responseBody?: unknown; cause?: unknown }
  const parts: string[] = []
  if (typeof e.message === 'string') parts.push(e.message)
  if (typeof e.responseBody === 'string') parts.push(e.responseBody)
  if (e.cause) parts.push(...collectErrorText(e.cause, depth + 1))
  return parts
}

export function isToolsUnsupportedError(err: unknown): boolean {
  const text = collectErrorText(err).join('\n')
  return text.length > 0 && TOOLS_UNSUPPORTED_PATTERNS.some((re) => re.test(text))
}
