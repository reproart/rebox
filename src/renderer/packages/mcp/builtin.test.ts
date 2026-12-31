import { afterAll, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import { BUILTIN_MCP_SERVERS } from './builtin'

describe('BUILTIN_MCP_SERVERS', () => {
  afterAll(() => i18n.changeLanguage('en'))

  it('describes the servers in the language of the app now, not in that of the moment the list was made', async () => {
    const describeCore = () => BUILTIN_MCP_SERVERS.find((s) => s.id === 'core')?.description
    await i18n.changeLanguage('en')
    expect(describeCore()).toMatch(/^Functions of Rebox itself/)
    await i18n.changeLanguage('ru')
    expect(describeCore()).toMatch(/^Собственные функции Rebox/)
  })

  it('keeps the names the tools are called by, and shows labels that begin with them', () => {
    // a changed name would lose saved permissions and leave old chats with tools nobody has
    expect(BUILTIN_MCP_SERVERS.map((s) => s.name)).toEqual(
      ['Core', 'Files', 'Docs', 'Shell', 'Context7'].filter((n) => BUILTIN_MCP_SERVERS.some((s) => s.name === n))
    )
    for (const server of BUILTIN_MCP_SERVERS) {
      expect(server.label.startsWith(server.name), server.label).toBe(true)
      expect(server.label.length).toBeGreaterThan(server.name.length)
    }
  })
})
