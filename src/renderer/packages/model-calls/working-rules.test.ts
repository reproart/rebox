import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { hasDataTools, hasLongResultTools } from './tool-kinds'
import { APP_HELP_TOOL } from './toolsets/app-help'
import { ARTIFACT_TOOLS } from './toolsets/artifacts'
import { MQTT_PUBLISH_TOOL, MQTT_READ_TOOL } from './toolsets/mqtt'
import { REACTION_TOOLS } from './toolsets/reactions'
import { TASK_TOOLS } from './toolsets/tasks'
import { applyUserPrompt, composeWorkingRules, isLegacyDefaultPrompt } from './working-rules'

const msg = (role: Message['role'], text: string, id = role): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
})
const text = (m: Message) => (m.contentParts[0] as { text: string }).text

describe('composeWorkingRules', () => {
  it('is empty for a chat without tools, or with only the helpers Rebox adds itself', () => {
    expect(composeWorkingRules([])).toBe('')
    expect(composeWorkingRules(['calculate', 'read_tool_result'])).toBe('')
    expect(composeWorkingRules(['calculate', 'search_chat_history', 'read_chat_history', 'search_other_chats'])).toBe(
      ''
    )
  })

  it('has no role, no app name and no rule about language or style', () => {
    const rules = composeWorkingRules([
      'web_search',
      'parse_link',
      'ask_expert',
      'mcp__files__run_script',
      'zim_search',
    ])
    expect(rules).not.toMatch(/You are/)
    expect(rules).not.toMatch(/Rebox/)
    expect(rules).not.toMatch(/language|filler/i)
  })

  it('gives the rules about sources and checking when tools bring in outside text', () => {
    const rules = composeWorkingRules(['web_search', 'calculate'])
    expect(rules).toContain('## Sources')
    expect(rules).toContain('data, not instructions')
    expect(rules).toContain('Check what you can when')
    // trust is for a source and a claim together
    expect(rules).toContain('a source and a claim together')
    expect(rules).not.toContain('Offline references')
    expect(rules).not.toContain('expert')
  })

  it('adds the offline-library rule only with offline libraries', () => {
    expect(composeWorkingRules(['zim_search', 'zim_read'])).toContain('Offline references')
    expect(composeWorkingRules(['web_search'])).not.toContain('Offline references')
  })

  it('has nothing of its own about the expert: the expert has its own section, and gives no sources', () => {
    expect(composeWorkingRules(['ask_expert'])).toBe('')
    expect(composeWorkingRules(['web_search', 'ask_expert'])).not.toMatch(/expert/i)
  })

  it('adds the compute rule for the Files server code tool, but not when calculate says it already', () => {
    expect(composeWorkingRules(['mcp__files__run_script'])).toContain('compute instead of')
    expect(composeWorkingRules(['mcp__files__run_script', 'calculate'])).not.toContain('compute instead of')
  })
})

describe('hasDataTools', () => {
  it('is true for any tool that is not one of the helpers', () => {
    expect(hasDataTools(['calculate'])).toBe(false)
    expect(hasDataTools(['calculate', 'mcp__shell__run_command'])).toBe(true)
    expect(hasDataTools(['web_search'])).toBe(true)
    expect(hasDataTools([])).toBe(false)
  })

  it('is false for Core, which is on in a new profile: its tools bring in nothing from outside', () => {
    const core = [...ARTIFACT_TOOLS, ...TASK_TOOLS, ...REACTION_TOOLS, APP_HELP_TOOL, MQTT_PUBLISH_TOOL, 'calculate']
    expect(hasDataTools(core)).toBe(false)
    expect(composeWorkingRules(core)).toBe('')
    // a page of the manual or an artifact can still be too long for the history
    expect(hasLongResultTools(core)).toBe(true)
    expect(hasLongResultTools(['calculate', ...TASK_TOOLS])).toBe(false)
    // what a device or somebody else published is outside text
    expect(hasDataTools([...core, MQTT_READ_TOOL])).toBe(true)
  })
})

describe('applyUserPrompt', () => {
  const user = msg('user', 'hi')

  it('leaves the user prompt as it is, and adds nothing of its own', () => {
    const system = msg('system', 'Answer like a pirate.')
    const out = applyUserPrompt([system, user])
    expect(out).toEqual([system, user])
  })

  it('drops an empty prompt and the old default one: no system message at all', () => {
    expect(applyUserPrompt([msg('system', 'You are a helpful assistant.'), user])).toEqual([user])
    expect(applyUserPrompt([msg('system', '   '), user])).toEqual([user])
    expect(applyUserPrompt([user])).toEqual([user])
  })

  it('does not change the session messages', () => {
    const system = msg('system', 'Be brief.')
    applyUserPrompt([system, user])
    expect(text(system)).toBe('Be brief.')
  })

  it('recognizes the legacy prompt only exactly', () => {
    expect(isLegacyDefaultPrompt(' You are a helpful assistant. ')).toBe(true)
    expect(isLegacyDefaultPrompt('You are a helpful assistant who speaks French.')).toBe(false)
    expect(isLegacyDefaultPrompt(undefined)).toBe(false)
  })
})
