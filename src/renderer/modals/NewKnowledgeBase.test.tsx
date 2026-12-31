// @vitest-environment jsdom
import NiceModal from '@ebay/nice-modal-react'
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  installed: true,
  providers: [] as unknown[],
  create: vi.fn(async (input: { name: string }) => ({ id: 3, name: input.name, failed: [] as string[] })),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/useScreenChange', () => ({ useIsSmallScreen: () => false }))
vi.mock('@/hooks/useProviders', () => ({ useProviders: () => ({ providers: h.providers }) }))
vi.mock('@/packages/knowledge-base-files', () => ({ createBaseFromFiles: h.create }))
vi.mock('@/packages/toast', () => ({ toastError: vi.fn() }))
vi.mock('@/stores/toastActions', () => ({ add: vi.fn() }))
vi.mock('@/components/knowledge-base/LocalEmbeddingsCard', async () => {
  const { useEffect } = await import('react')
  return {
    LocalEmbeddingsCard: ({ onInstalledChange }: { onInstalledChange: (on: boolean) => void }) => {
      useEffect(() => onInstalledChange(h.installed), [onInstalledChange])
      return <div>download</div>
    },
  }
})

import NewKnowledgeBase from './NewKnowledgeBase'

window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
})) as never
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never

beforeEach(() => {
  vi.clearAllMocks()
  h.installed = true
  h.providers = []
})
afterEach(cleanup)

const files = [new File(['a'], 'Contracts 2026.pdf')]
async function show() {
  render(
    <MantineProvider env="test">
      <NiceModal.Provider>
        <div />
      </NiceModal.Provider>
    </MantineProvider>
  )
  let result: Promise<unknown> = Promise.resolve()
  act(() => {
    result = NiceModal.show(NewKnowledgeBase, { files })
  })
  await screen.findByText('New knowledge base')
  return result
}
const create = () => screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement

describe('NewKnowledgeBase', () => {
  it('is one click with the offline model: named after the file, searched on this computer', async () => {
    const result = show()
    await waitFor(() => expect(create().disabled).toBe(false))
    fireEvent.click(create())
    expect(await result).toEqual({ id: 3, name: 'Contracts 2026' })
    expect(h.create).toHaveBeenCalledWith({
      name: 'Contracts 2026',
      embeddingModel: expect.stringMatching(/local/),
      files,
    })
  })

  it("never takes a provider's model by itself, because the files would go there", async () => {
    h.installed = false
    h.providers = [{ id: 'cloud', name: 'Cloud', models: [{ modelId: 'emb', type: 'embedding' }] }]
    void show()
    await screen.findByText('The text of the files is then sent to this provider.')
    expect(create().disabled).toBe(true)
  })
})
