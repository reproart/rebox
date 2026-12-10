import type { CopilotDetail } from '@shared/types'
import { describe, expect, it } from 'vitest'
import {
  copilotAnswerNote,
  filterCopilots,
  makeCopilotCall,
  resourcesForCall,
  settingsForCall,
  slashQuery,
} from './copilot-call'

const cp = (name: string, extra: Partial<CopilotDetail> = {}): CopilotDetail => ({
  id: name,
  name,
  prompt: ` You are ${name}. `,
  ...extra,
})

describe('the slash that opens the list of copilots', () => {
  it('is a slash and a name being typed, and nothing else in the input', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/trans')).toBe('trans')
    expect(slashQuery('/Перев')).toBe('Перев')
  })

  it('does not trigger for prose, paths or a slash later in the text', () => {
    for (const text of ['', 'hello /trans', '/usr/bin/env', '/trans lator', '/trans\nlator', ' /trans', '//']) {
      expect(slashQuery(text)).toBeNull()
    }
  })
})

describe('copilots that fit what was typed', () => {
  const list = [cp('Translator'), cp('Code reviewer'), cp('Transcriber'), cp('Report style'), cp('')]

  it('shows all of them (with a name) for a bare slash', () => {
    expect(filterCopilots(list, '').map((c) => c.name)).toEqual([
      'Translator',
      'Code reviewer',
      'Transcriber',
      'Report style',
    ])
  })

  it('puts names that start with the text before those that contain it, ignoring case', () => {
    expect(filterCopilots(list, 'tran').map((c) => c.name)).toEqual(['Translator', 'Transcriber'])
    expect(filterCopilots(list, 'REV').map((c) => c.name)).toEqual(['Code reviewer'])
    expect(filterCopilots(list, 'e').map((c) => c.name)).toEqual(['Code reviewer', 'Transcriber', 'Report style'])
    expect(filterCopilots(list, 'zzz')).toEqual([])
  })

  it('shows at most eight', () => {
    const many = Array.from({ length: 20 }, (_, i) => cp(`Copilot ${i}`))
    expect(filterCopilots(many, '')).toHaveLength(8)
  })
})

describe('the copilot kept on a message', () => {
  it('is a snapshot of the prompt, with the profile as far as it is usable here', () => {
    const copilot = cp('Analyst', {
      profile: {
        provider: 'openai',
        modelId: 'gpt-x',
        knowledgeBases: [
          { id: 1, name: 'Contracts' },
          { id: 2, name: 'Gone' },
        ],
      },
    })
    const call = makeCopilotCall(copilot, { knowledgeBases: [{ id: 1, name: 'Contracts' }] })
    expect(call).toEqual({
      id: 'Analyst',
      name: 'Analyst',
      prompt: 'You are Analyst.',
      profile: { provider: 'openai', modelId: 'gpt-x', knowledgeBases: [{ id: 1, name: 'Contracts' }] },
    })
  })

  it('has no profile when the copilot has none, or nothing of it is left', () => {
    expect(makeCopilotCall(cp('Plain'))).toEqual({ id: 'Plain', name: 'Plain', prompt: 'You are Plain.' })
    const gone = cp('Gone', { profile: { knowledgeBases: [{ id: 9, name: 'Nowhere' }] } })
    expect(makeCopilotCall(gone, { knowledgeBases: [] })).not.toHaveProperty('profile')
  })

  it('keeps the skills of the copilot, cleaned, and none when it has none', () => {
    const skills = [
      { name: ' Report style ', description: 'for reports', content: ' Headings first. ' },
      { name: 'report style', description: 'a duplicate', content: 'x' },
      { name: 'Empty', description: '', content: '  ' },
    ]
    expect(makeCopilotCall(cp('Writer', { skills })).skills).toEqual([
      { name: 'Report style', description: 'for reports', content: 'Headings first.' },
    ])
    expect(makeCopilotCall(cp('Plain'))).not.toHaveProperty('skills')
    expect(makeCopilotCall(cp('Bare', { skills: [] }))).not.toHaveProperty('skills')
  })

  it('tells the model to follow the instructions for this message only', () => {
    const note = copilotAnswerNote(makeCopilotCall(cp('Translator')))
    expect(note).toContain('"Translator"')
    expect(note).toContain('this message only')
    expect(note).toContain('You are Translator.')
  })
})

describe('what the answer to a message called with a copilot is run with', () => {
  const call = makeCopilotCall(
    cp('Fast', {
      profile: { provider: 'openai', modelId: 'mini', temperature: 0.1, webBrowsing: false, mcpServers: [] },
    })
  )
  const chat = {
    webBrowsing: true,
    knowledgeBases: [{ id: 5, name: 'Mine' }],
    zimBooks: [{ id: 'wiki', title: 'Wikipedia' }],
  }

  it('puts the copilot model and settings over the chat settings, and changes nothing without a profile', () => {
    const settings = { provider: 'anthropic', modelId: 'sonnet', maxContextMessageCount: 10 }
    expect(settingsForCall(settings, call)).toEqual({
      provider: 'openai',
      modelId: 'mini',
      temperature: 0.1,
      mcpServers: [],
      maxContextMessageCount: 10,
    })
    expect(settingsForCall(settings, undefined)).toBe(settings)
    expect(settingsForCall(settings, makeCopilotCall(cp('Plain')))).toBe(settings)
    expect(settings.provider).toBe('anthropic')
  })

  it('takes web search, knowledge bases and books from the copilot where it sets them, else from the chat', () => {
    expect(resourcesForCall(call, chat)).toEqual({
      webBrowsing: false,
      knowledgeBases: chat.knowledgeBases,
      zimBooks: chat.zimBooks,
    })
    const withBase = makeCopilotCall(cp('Lawyer', { profile: { knowledgeBases: [{ id: 1, name: 'Law' }] } }), {
      knowledgeBases: [{ id: 1, name: 'Law' }],
    })
    expect(resourcesForCall(withBase, chat).knowledgeBases).toEqual([{ id: 1, name: 'Law' }])
    expect(resourcesForCall(undefined, chat)).toEqual(chat)
  })
})
