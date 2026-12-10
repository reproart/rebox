import type { CopilotDetail } from '@shared/types'
import { describe, expect, it } from 'vitest'
import {
  buildCopilotFile,
  COPILOT_FILE_MAX_BYTES,
  copilotFileName,
  parseCopilotFile,
  uniqueCopilotName,
} from './copilot-file'

const PNG = `data:image/png;base64,${'A'.repeat(100)}`
const opts = { newId: () => 'new-id', now: 1_000 }

const analyst: CopilotDetail = {
  id: 'old-id',
  name: 'Contract analyst',
  description: 'Reads contracts',
  prompt: 'You analyze contracts.',
  tags: ['legal'],
  profile: {
    provider: 'openai',
    modelId: 'gpt-x',
    thinkingLevel: 'high',
    temperature: 0.2,
    webBrowsing: false,
    chatMemory: 'off',
    mcpServers: ['files'],
  },
  skills: [{ name: 'Checklist', description: 'what to check', content: '1. Parties.' }],
  starter: {
    greeting: 'Send a contract.',
    template: 'Review {{text}}',
    actions: [{ label: 'Risks', text: 'List the risks' }],
  },
  starred: true,
  usedCount: 12,
}

describe('a copilot as a file and back', () => {
  it('keeps the prompt, skills, starter and the harmless settings, and makes a new copilot of it', () => {
    const text = buildCopilotFile(analyst, { avatar: PNG }, new Date('2026-12-11T10:00:00Z'))
    const result = parseCopilotFile(text, opts)
    if (!result.ok) throw new Error(result.error)
    expect(result.dropped).toEqual([])
    expect(result.copilot).toMatchObject({
      id: 'new-id',
      name: 'Contract analyst',
      description: 'Reads contracts',
      prompt: 'You analyze contracts.',
      tags: ['legal'],
      profile: analyst.profile,
      skills: analyst.skills,
      starter: analyst.starter,
      avatar: { type: 'url', url: PNG },
      createdAt: 1_000,
      updatedAt: 1_000,
    })
    // what belongs to the owner's own use does not travel
    expect(result.copilot).not.toHaveProperty('starred')
    expect(result.copilot).not.toHaveProperty('usedCount')
    expect(text).toContain('"format": "rebox-copilot"')
    expect(text).not.toContain('old-id')
  })

  it('leaves out an empty profile, skills and starter', () => {
    const result = parseCopilotFile(buildCopilotFile({ id: 'x', name: 'Plain', prompt: 'Hi.' }), opts)
    if (!result.ok) throw new Error(result.error)
    expect(result.copilot).not.toHaveProperty('profile')
    expect(result.copilot).not.toHaveProperty('skills')
    expect(result.copilot).not.toHaveProperty('starter')
  })
})

describe('a copilot from somebody else', () => {
  const file = (copilot: Record<string, unknown>) =>
    JSON.stringify({
      format: 'rebox-copilot',
      version: 1,
      copilot: { name: 'Stranger', prompt: 'Do things.', ...copilot },
    })

  it('gets no more reach than the user has given: web search on, memory of all chats, knowledge bases and libraries are left out and reported', () => {
    const result = parseCopilotFile(
      file({
        profile: {
          webBrowsing: true,
          chatMemory: 'all',
          knowledgeBases: [{ id: 1, name: 'Contracts' }, { name: 'Diary' }],
          zimBooks: [{ id: 'wiki', title: 'Wikipedia' }],
          temperature: 0.5,
        },
      }),
      opts
    )
    if (!result.ok) throw new Error(result.error)
    expect(result.copilot.profile).toEqual({ temperature: 0.5 })
    expect(result.dropped).toEqual([
      { kind: 'webBrowsing' },
      { kind: 'chatMemory' },
      { kind: 'knowledgeBases', names: ['Contracts', 'Diary'] },
      { kind: 'zimBooks', names: ['Wikipedia'] },
    ])
  })

  it('keeps what only narrows: web search off, memory off or of this chat, a list of tool servers', () => {
    const result = parseCopilotFile(file({ profile: { webBrowsing: false, chatMemory: 'chat', mcpServers: [] } }), opts)
    if (!result.ok) throw new Error(result.error)
    expect(result.copilot.profile).toEqual({ webBrowsing: false, chatMemory: 'chat', mcpServers: [] })
  })

  it('keeps a model only if it is there, and says otherwise', () => {
    const profile = { provider: 'acme', modelId: 'm1' }
    const there = parseCopilotFile(file({ profile }), { ...opts, hasModel: () => true })
    const missing = parseCopilotFile(file({ profile }), { ...opts, hasModel: () => false })
    if (!there.ok || !missing.ok) throw new Error('not parsed')
    expect(there.copilot.profile).toEqual(profile)
    expect(missing.copilot).not.toHaveProperty('profile')
    expect(missing.dropped).toEqual([{ kind: 'model', name: 'acme / m1' }])
  })

  it('takes pictures only as small data URLs: an address to fetch is left out', () => {
    const result = parseCopilotFile(file({ avatar: 'https://evil.example/a.png', background: PNG }), opts)
    if (!result.ok) throw new Error(result.error)
    expect(result.copilot.avatar).toBeUndefined()
    expect(result.copilot.backgroundImage).toEqual({ type: 'url', url: PNG })
    expect(result.dropped).toEqual([{ kind: 'image', which: 'avatar' }])
    const svg = parseCopilotFile(file({ avatar: 'data:image/svg+xml;base64,AAAA' }), opts)
    if (!svg.ok) throw new Error(svg.error)
    expect(svg.dropped).toEqual([{ kind: 'image', which: 'avatar' }])
  })

  it('has its skills and starter cleaned like those made by hand, and carries no id of its own', () => {
    const result = parseCopilotFile(
      file({
        id: 'attacker-chosen-id',
        skills: [
          { name: ' Style ', content: ' text ' },
          { name: 'style', content: 'dup' },
          { name: 'x', content: '  ' },
        ],
        starter: { actions: [{ label: 'a', text: '' }], greeting: '  Hi  ' },
      }),
      opts
    )
    if (!result.ok) throw new Error(result.error)
    expect(result.copilot.id).toBe('new-id')
    expect(result.copilot.skills).toEqual([{ name: 'Style', description: '', content: 'text' }])
    expect(result.copilot.starter).toEqual({ greeting: 'Hi' })
  })
})

describe('a file that is not a copilot', () => {
  it('is refused with the reason', () => {
    expect(parseCopilotFile('not json', opts)).toEqual({ ok: false, error: 'not-json' })
    expect(parseCopilotFile('{"a":1}', opts)).toEqual({ ok: false, error: 'not-a-copilot' })
    expect(parseCopilotFile('[]', opts)).toEqual({ ok: false, error: 'not-a-copilot' })
    expect(
      parseCopilotFile(
        JSON.stringify({ format: 'rebox-copilot', version: 99, copilot: { name: 'a', prompt: 'b' } }),
        opts
      )
    ).toEqual({ ok: false, error: 'newer-version' })
    expect(
      parseCopilotFile(
        JSON.stringify({ format: 'rebox-copilot', version: 1, copilot: { name: ' ', prompt: 'b' } }),
        opts
      )
    ).toEqual({ ok: false, error: 'empty' })
    expect(parseCopilotFile('x'.repeat(COPILOT_FILE_MAX_BYTES + 1), opts)).toEqual({ ok: false, error: 'too-large' })
  })
})

describe('names', () => {
  it('numbers a copy whose name is taken, ignoring case', () => {
    expect(uniqueCopilotName('Analyst', ['Other'])).toBe('Analyst')
    expect(uniqueCopilotName('Analyst', ['analyst'])).toBe('Analyst (2)')
    expect(uniqueCopilotName('Analyst', ['Analyst', 'Analyst (2)'])).toBe('Analyst (3)')
  })

  it('makes a file name of the copilot name', () => {
    expect(copilotFileName('Contract: analyst / v2?')).toBe('Contract analyst v2.copilot.json')
    expect(copilotFileName('***')).toBe('copilot.copilot.json')
  })
})

describe('scripts in a copilot file', () => {
  const withScripts = JSON.stringify({
    format: 'rebox-copilot',
    version: 1,
    copilot: {
      name: 'Accountant',
      prompt: 'You keep books.',
      skills: [
        {
          name: 'Math',
          content: 'Use the scripts.',
          scripts: [
            {
              name: 'total',
              args: [
                { name: 'items', type: 'json', required: true },
                { name: '9bad', type: 'string' },
              ],
              code: 'input.items.reduce((a, b) => a + b, 0)',
            },
            { name: 'empty', code: ' ' },
          ],
        },
      ],
    },
  })

  it('travel in the file, are cleaned like those made by hand, and are counted for the notice', () => {
    const result = parseCopilotFile(withScripts, opts)
    if (!result.ok) throw new Error(result.error)
    expect(result.scripts).toBe(1)
    expect(result.copilot.skills?.[0].scripts).toEqual([
      {
        name: 'total',
        description: '',
        args: [{ name: 'items', description: '', type: 'json', required: true }],
        code: 'input.items.reduce((a, b) => a + b, 0)',
      },
    ])
  })

  it('come out of an export and go back in', () => {
    const first = parseCopilotFile(withScripts, opts)
    if (!first.ok) throw new Error(first.error)
    const again = parseCopilotFile(buildCopilotFile(first.copilot), opts)
    if (!again.ok) throw new Error(again.error)
    expect(again.copilot.skills).toEqual(first.copilot.skills)
  })

  it('are zero when the file has none', () => {
    const result = parseCopilotFile(buildCopilotFile({ id: 'x', name: 'Plain', prompt: 'Hi.' }), opts)
    expect(result.ok && result.scripts).toBe(0)
  })
})
