import type { CopilotProfile } from '@shared/types'
import { describe, expect, it } from 'vitest'
import {
  applyProfileToSettings,
  cleanProfile,
  describeProfile,
  profileSessionSettings,
  usableProfile,
} from './copilot-profile'

const translator: CopilotProfile = {
  provider: 'openai',
  modelId: 'gpt-mini',
  thinkingLevel: 'off',
  temperature: 0.2,
  chatMemory: 'off',
  mcpServers: [],
}

describe('copilot profile in the settings of a new chat', () => {
  it('sets only what the profile has, and a model only as a pair', () => {
    expect(profileSessionSettings(undefined)).toEqual({})
    expect(profileSessionSettings({ temperature: 0.5 })).toEqual({ temperature: 0.5 })
    expect(profileSessionSettings({ provider: 'openai' })).toEqual({})
    expect(profileSessionSettings(translator)).toEqual({
      provider: 'openai',
      modelId: 'gpt-mini',
      thinkingLevel: 'off',
      temperature: 0.2,
      chatMemory: 'off',
      mcpServers: [],
    })
  })

  it('puts the profile over the chosen settings and keeps what it does not touch', () => {
    const current = { provider: 'anthropic', modelId: 'sonnet', maxContextMessageCount: 20 }
    expect(applyProfileToSettings(current, { temperature: 0.3 })).toEqual({ ...current, temperature: 0.3 })
    expect(applyProfileToSettings(current, translator)).toMatchObject({
      provider: 'openai',
      modelId: 'gpt-mini',
      maxContextMessageCount: 20,
    })
  })

  it('takes back what the earlier copilot set when another one is chosen, or none', () => {
    const first = applyProfileToSettings({ maxContextMessageCount: 20 }, translator)
    const second = applyProfileToSettings(first, { temperature: 0.9 }, translator)
    expect(second).toEqual({ maxContextMessageCount: 20, temperature: 0.9 })
    expect(applyProfileToSettings(first, undefined, translator)).toEqual({ maxContextMessageCount: 20 })
    expect(applyProfileToSettings(applyProfileToSettings(undefined, translator), undefined, translator)).toBeUndefined()
  })

  it('does not change the settings it was given', () => {
    const current = { temperature: 1 }
    applyProfileToSettings(current, translator)
    expect(current).toEqual({ temperature: 1 })
  })
})

describe('cleaning a profile for saving', () => {
  it('drops empty fields, a half model and out-of-range temperatures, and gives nothing for "as usual"', () => {
    expect(cleanProfile({})).toBeUndefined()
    expect(cleanProfile({ provider: 'openai', knowledgeBases: [], zimBooks: [] })).toBeUndefined()
    expect(cleanProfile({ temperature: 5 })).toEqual({ temperature: 2 })
    expect(cleanProfile({ temperature: Number.NaN })).toBeUndefined()
  })

  it('keeps an explicit "off" and an empty list of tool servers (none), which differ from unset', () => {
    expect(cleanProfile({ webBrowsing: false, chatMemory: 'off', mcpServers: [] })).toEqual({
      webBrowsing: false,
      chatMemory: 'off',
      mcpServers: [],
    })
  })
})

describe('what of a profile is usable here', () => {
  const profile: CopilotProfile = {
    knowledgeBases: [
      { id: 1, name: 'Contracts' },
      { id: 2, name: 'Gone' },
    ],
    zimBooks: [
      { id: 'wiki', title: 'Wikipedia' },
      { id: 'old', title: 'Old' },
    ],
  }

  it('leaves out knowledge bases and library books that are not there', () => {
    const usable = usableProfile(profile, {
      knowledgeBases: [
        { id: 1, name: 'Contracts' },
        { id: 3, name: 'Other' },
      ],
      zimBookIds: ['wiki'],
    })
    expect(usable?.knowledgeBases).toEqual([{ id: 1, name: 'Contracts' }])
    expect(usable?.zimBooks?.map((b) => b.id)).toEqual(['wiki'])
  })

  it('finds a base by its name when its number differs (another machine), and does not take another base of the same number', () => {
    const moved = usableProfile(profile, { knowledgeBases: [{ id: 7, name: 'Contracts' }] })
    expect(moved?.knowledgeBases).toEqual([{ id: 7, name: 'Contracts' }])
    const clash = usableProfile(profile, { knowledgeBases: [{ id: 1, name: 'Holiday photos' }] })
    expect(clash?.knowledgeBases).toEqual([])
  })

  it('leaves them all when it is not known yet what exists', () => {
    expect(usableProfile(profile, {})?.knowledgeBases).toHaveLength(2)
    expect(usableProfile(undefined, {})).toBeUndefined()
  })
})

describe('a profile in words', () => {
  const t = (key: string) => key
  it('says nothing for no profile and names only what is set', () => {
    expect(describeProfile(undefined, t)).toEqual([])
    expect(describeProfile({}, t)).toEqual([])
    expect(
      describeProfile(
        {
          provider: 'openai',
          modelId: 'gpt-mini',
          temperature: 0.3,
          webBrowsing: false,
          knowledgeBases: [{ id: 1, name: 'Contracts' }],
          chatMemory: 'all',
          mcpServers: [],
        },
        t,
        'OpenAI · mini'
      )
    ).toEqual([
      'Model: OpenAI · mini',
      'Temperature: 0.3',
      'Web search: Off',
      'Knowledge Base: Contracts',
      'Memory of earlier conversations: All chats',
      'No tool servers in chats of this copilot',
    ])
  })
})
