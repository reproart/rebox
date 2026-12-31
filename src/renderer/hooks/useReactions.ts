import type { MqttSettings, MqttStatus, PublishLogEntry, Reaction, ReactionInput } from '@shared/reactions'
import { useCallback, useEffect, useState } from 'react'
import platform from '@/platform'

/** The reactions to events and the MQTT connection, as the main process holds them (see shared/reactions.ts) */

const invoke = <T>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

export type SaveResult = { ok: true; reaction: Reaction } | { ok: false; error: string }

export const reactionsApi = {
  list: () => invoke<Reaction[]>('reactions:list'),
  save: (input: ReactionInput, id?: string) => invoke<SaveResult>('reactions:save', input, id),
  setEnabled: (id: string, enabled: boolean) => invoke<void>('reactions:set-enabled', id, enabled),
  remove: (id: string) => invoke<boolean>('reactions:delete', id),
  resetState: (id: string) => invoke<void>('reactions:reset-state', id),
  state: (id: string) => invoke<Record<string, unknown>>('reactions:state', id),
  test: (draft: Pick<ReactionInput, 'topic' | 'reads' | 'pre' | 'prompt' | 'post' | 'delivery'>, sample: TestSample) =>
    invoke<TestStep[]>('reactions:test', draft, sample),
  mqtt: () => invoke<MqttSettings>('reactions:mqtt-get'),
  saveMqtt: (input: {
    url: string
    username?: string
    password?: string | null
    publishAllowed: string[]
    publishConfirm: string[]
    enabled?: boolean
  }) => invoke<{ ok: true; settings: MqttSettings } | { ok: false; error: string }>('reactions:mqtt-save', input),
  status: () => invoke<MqttStatus>('reactions:status'),
  publishLog: () => invoke<PublishLogEntry[]>('mqtt:log'),
}

/** What a test runs on (see main/reactions/engine.ts) */
export interface TestSample {
  topic: string
  payload: string
  answer?: string
  id?: string
  state?: Record<string, unknown>
  topics?: Record<string, string | { payload: string; retained?: boolean; age_seconds?: number }>
  /** more messages after the first, each with the state the one before left */
  more?: { topic?: string; payload: string }[]
}

export interface TestStep {
  step: 'pre' | 'model' | 'post' | 'deliver'
  ok: boolean
  result?: unknown
  error?: string
  log?: string
  state?: Record<string, unknown>
  publish?: { topic: string; payload: string; retain?: boolean }[]
  /** why some of it would not be published */
  refused?: string[]
  /** the topics the scripts got (payloads cut) */
  topics?: Record<string, string>
  /** ...those given for the test, not taken from the broker */
  given?: string[]
  note?: string
  /** in a series: the message this step belongs to, from 1 */
  message?: number
}

export function useReactions() {
  const [reactions, setReactions] = useState<Reaction[]>([])
  useEffect(() => {
    if (platform.type !== 'desktop' || !window.electronAPI?.onReactionsChanged) return
    let alive = true
    void reactionsApi.list().then((list) => alive && setReactions(list))
    const off = window.electronAPI.onReactionsChanged((list) => alive && setReactions(list))
    return () => {
      alive = false
      off()
    }
  }, [])
  const save = useCallback((input: ReactionInput, id?: string) => reactionsApi.save(input, id), [])
  return { reactions, save, setEnabled: reactionsApi.setEnabled, remove: reactionsApi.remove }
}

export function useMqttStatus(): MqttStatus | undefined {
  const [status, setStatus] = useState<MqttStatus>()
  useEffect(() => {
    if (platform.type !== 'desktop' || !window.electronAPI?.onReactionsStatus) return
    let alive = true
    void reactionsApi.status().then((s) => alive && setStatus(s))
    const off = window.electronAPI.onReactionsStatus((s) => alive && setStatus(s))
    return () => {
      alive = false
      off()
    }
  }, [])
  return status
}

/** What was published to MQTT lately: by the model in chats, Telegram, tasks, and by reactions */
export function useMqttPublishLog(): PublishLogEntry[] {
  const [log, setLog] = useState<PublishLogEntry[]>([])
  useEffect(() => {
    if (platform.type !== 'desktop' || !window.electronAPI?.onMqttPublished) return
    let alive = true
    void reactionsApi.publishLog().then((l) => alive && setLog(l))
    const off = window.electronAPI.onMqttPublished((l) => alive && setLog(l))
    return () => {
      alive = false
      off()
    }
  }, [])
  return log
}
