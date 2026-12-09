import { VOICE_MAX_SECONDS } from '@shared/voice'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toastError } from '@/packages/toast'
import { useSettingsStore } from '@/stores/settingsStore'
import { voiceApi } from './api'
import { MicrophoneError, VoiceRecorder } from './recorder'

/** `starting`: pressed, the microphone is being opened (it can take a moment): speak when it turns into `recording` */
export type VoicePhase = 'idle' | 'starting' | 'recording' | 'transcribing'

/**
 * Voice input of the input box: the first press starts recording, the second stops it and the text is
 * recognized (Whisper, on this computer) and handed to `onText`. Esc while recording drops the recording.
 * `onNeedModel` is called when the speech model is not installed yet.
 */
export function useVoiceInput(options: { onText: (text: string) => void; onNeedModel: () => void }) {
  const { t } = useTranslation()
  const voice = useSettingsStore((s) => s.voice)
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const recorder = useRef<VoiceRecorder | null>(null)
  const starting = useRef(false)
  const optionsRef = useRef(options)
  optionsRef.current = options

  const model = voice?.model ?? 'base'
  const language = voice?.language ?? ''

  // the timer on the button
  useEffect(() => {
    if (phase !== 'recording') return
    const timer = setInterval(() => setSeconds(Math.floor(recorder.current?.seconds ?? 0)), 250)
    return () => clearInterval(timer)
  }, [phase])

  const finish = useCallback(async () => {
    const rec = recorder.current
    if (!rec) return
    recorder.current = null
    setPhase('transcribing')
    setLevel(0)
    try {
      const samples = await rec.stop()
      const result = await voiceApi.transcribe(samples, model, language)
      if (!result.ok) {
        if (result.code === 'not-installed') optionsRef.current.onNeedModel()
        else toastError(result.error)
      } else if (!result.text.trim()) {
        toastError(t('No speech was heard. Check that the right microphone is selected and try again.'))
      } else {
        optionsRef.current.onText(result.text)
      }
    } catch (e) {
      toastError(`${t('Voice input failed')}: ${(e as Error).message}`)
    } finally {
      setPhase('idle')
      setSeconds(0)
    }
  }, [model, language, t])

  const cancel = useCallback(async () => {
    const rec = recorder.current
    recorder.current = null
    setPhase('idle')
    setSeconds(0)
    setLevel(0)
    await rec?.cancel()
  }, [])

  const toggle = useCallback(async () => {
    if (phase === 'transcribing' || phase === 'starting' || starting.current) return
    if (phase === 'recording') {
      await finish()
      return
    }
    starting.current = true
    // the button reacts at once; opening the microphone takes a while
    setPhase('starting')
    try {
      // without the model there is nothing to record for
      const status = await voiceApi.status(model)
      if (status.state !== 'installed') {
        setPhase('idle')
        optionsRef.current.onNeedModel()
        return
      }
      recorder.current = await VoiceRecorder.start({
        onLevel: setLevel,
        // a recording that reached the limit is recognized as it is
        onLimit: () => void finish(),
      })
      setSeconds(0)
      setPhase('recording')
    } catch (e) {
      setPhase('idle')
      if (e instanceof MicrophoneError) {
        toastError(
          e.reason === 'denied'
            ? t('The microphone is blocked. Allow Rebox to use it in the system settings (Privacy → Microphone).')
            : e.reason === 'no-device'
              ? t('No microphone was found.')
              : `${t('The microphone could not be used')}: ${e.message}`
        )
      } else toastError((e as Error).message)
    } finally {
      starting.current = false
    }
  }, [phase, model, finish, t])

  // Esc drops the recording
  useEffect(() => {
    if (phase !== 'recording') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, cancel])

  // the window goes away or the chat changes: the microphone is let go
  useEffect(
    () => () => {
      void recorder.current?.cancel()
      recorder.current = null
    },
    []
  )

  return { phase, seconds, level, toggle, maxSeconds: VOICE_MAX_SECONDS }
}
