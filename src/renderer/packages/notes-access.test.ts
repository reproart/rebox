import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ notesForModel: undefined as boolean | undefined }))
const show = vi.hoisted(() => vi.fn())
vi.mock('@ebay/nice-modal-react', () => ({ default: { show } }))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: {
    getState: () => ({ ...state, setSettings: (patch: object) => Object.assign(state, patch) }),
  },
}))
const { askAboutNotesOnce } = await import('./notes-access')
const settled = () => new Promise((r) => setTimeout(r, 0))

describe('askAboutNotesOnce', () => {
  beforeEach(() => {
    state.notesForModel = undefined
    show.mockReset()
  })

  it.each([true, false])('asks once and keeps the answer (%s)', async (answer) => {
    show.mockResolvedValue(answer)
    askAboutNotesOnce()
    askAboutNotesOnce() // a second note saved while the question is open
    await settled()
    expect(state.notesForModel).toBe(answer)
    askAboutNotesOnce()
    await settled()
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('does not throw when the question cannot be shown, and asks another time', async () => {
    show.mockImplementation(() => {
      throw new Error('no provider')
    })
    expect(() => askAboutNotesOnce()).not.toThrow()
    await settled()
    expect(state.notesForModel).toBeUndefined()
    show.mockReset()
    show.mockResolvedValue(true)
    askAboutNotesOnce()
    await settled()
    expect(state.notesForModel).toBe(true)
  })

  it('does not ask someone who has used the switch', () => {
    state.notesForModel = false
    askAboutNotesOnce()
    expect(show).not.toHaveBeenCalled()
  })
})
