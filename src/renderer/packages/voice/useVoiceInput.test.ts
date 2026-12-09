// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  transcribe: vi.fn(),
  start: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/packages/toast', () => ({ toastError: mocks.toast }))
vi.mock('@/stores/settingsStore', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ voice: undefined }),
}))
vi.mock('./api', () => ({ voiceApi: { status: mocks.status, transcribe: mocks.transcribe } }))
vi.mock('./recorder', () => ({
  VoiceRecorder: { start: mocks.start },
  MicrophoneError: class MicrophoneError extends Error {
    constructor(
      readonly reason: string,
      message: string
    ) {
      super(message)
    }
  },
}))

const { useVoiceInput } = await import('./useVoiceInput')
const { MicrophoneError } = await import('./recorder')

const fakeRecorder = () => ({
  seconds: 0,
  stop: vi.fn(async () => new Float32Array(16000)),
  cancel: vi.fn(async () => undefined),
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.status.mockResolvedValue({ state: 'installed' })
})

describe('useVoiceInput', () => {
  it('reacts at once to the press (starting), and is recording only when the microphone is open', async () => {
    let openMicrophone: (r: unknown) => void = () => undefined
    mocks.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          openMicrophone = resolve
        })
    )
    const { result } = renderHook(() => useVoiceInput({ onText: vi.fn(), onNeedModel: vi.fn() }))
    expect(result.current.phase).toBe('idle')

    let pressed: Promise<void> = Promise.resolve()
    act(() => {
      pressed = result.current.toggle()
    })
    // the microphone is still being opened, but the button has already changed
    expect(result.current.phase).toBe('starting')

    // a second press while it opens does nothing
    await act(async () => {
      await result.current.toggle()
    })
    expect(mocks.start).toHaveBeenCalledTimes(1)

    await act(async () => {
      openMicrophone(fakeRecorder())
      await pressed
    })
    expect(result.current.phase).toBe('recording')
  })

  it('goes back to idle, and asks for the model, when it is not installed', async () => {
    mocks.status.mockResolvedValue({ state: 'not-installed' })
    const onNeedModel = vi.fn()
    const { result } = renderHook(() => useVoiceInput({ onText: vi.fn(), onNeedModel }))
    await act(async () => {
      await result.current.toggle()
    })
    expect(result.current.phase).toBe('idle')
    expect(onNeedModel).toHaveBeenCalledTimes(1)
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('goes back to idle with a message when the microphone cannot be opened', async () => {
    mocks.start.mockRejectedValue(new MicrophoneError('denied', 'no'))
    const { result } = renderHook(() => useVoiceInput({ onText: vi.fn(), onNeedModel: vi.fn() }))
    await act(async () => {
      await result.current.toggle()
    })
    expect(result.current.phase).toBe('idle')
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('blocked'))
  })

  it('records, recognizes on the second press and hands the text over', async () => {
    mocks.start.mockResolvedValue(fakeRecorder())
    mocks.transcribe.mockResolvedValue({ ok: true, text: 'привет', seconds: 1 })
    const onText = vi.fn()
    const { result } = renderHook(() => useVoiceInput({ onText, onNeedModel: vi.fn() }))
    await act(async () => {
      await result.current.toggle()
    })
    expect(result.current.phase).toBe('recording')
    await act(async () => {
      await result.current.toggle()
    })
    expect(onText).toHaveBeenCalledWith('привет')
    expect(result.current.phase).toBe('idle')
  })
})
