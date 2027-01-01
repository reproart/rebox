import { expect, it } from 'vitest'
import { throughCallTool } from './abstract-ai-sdk'

const call = (toolName: string, tools: object) =>
  throughCallTool({ toolCall: { type: 'tool-call', toolCallId: 'c', toolName, input: '{"q":1}' }, tools } as never)

it('puts a call of a listed tool by its own name through, and touches nothing else', async () => {
  expect(await call('web_search', { call_tool: {} })).toMatchObject({
    toolCallId: 'c',
    toolName: 'call_tool',
    input: '{"name":"web_search","arguments":{"q":1}}',
  })
  expect(await call('web_search', { calculate: {} })).toBeNull()
  expect(await call('calculate', { call_tool: {}, calculate: {} })).toBeNull()
})
