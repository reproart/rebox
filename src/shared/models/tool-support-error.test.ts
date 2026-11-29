import { describe, expect, it } from 'vitest'
import { ApiError } from './errors'
import { isToolsUnsupportedError } from './tool-support-error'

describe('isToolsUnsupportedError', () => {
  it.each([
    'registry.ollama.ai/library/gemma2:2b does not support tools',
    '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set',
    'No endpoints found that support tool use. To learn more about provider routing, visit: ...',
    'Function calling is not supported for this model',
    "This model doesn't support tool calling",
    'tools is not supported',
    'Unsupported parameter: tools',
  ])('matches %s', (message) => {
    expect(isToolsUnsupportedError(new Error(message))).toBe(true)
  })

  it('looks into ApiError response body and cause chain', () => {
    const apiError = new ApiError('Bad Request', '{"error":{"message":"model does not support tools"}}', 400)
    expect(isToolsUnsupportedError(apiError)).toBe(true)
    expect(isToolsUnsupportedError(new Error('wrapped', { cause: apiError }))).toBe(true)
  })

  it.each([
    'Incorrect API key provided',
    "This model's maximum context length is 8192 tokens",
    'Rate limit exceeded',
    'Tool execution failed: web_search returned 500',
  ])('ignores unrelated error %s', (message) => {
    expect(isToolsUnsupportedError(new Error(message))).toBe(false)
  })

  it('handles non-error values', () => {
    expect(isToolsUnsupportedError(undefined)).toBe(false)
    expect(isToolsUnsupportedError('does not support tools')).toBe(true)
  })
})
