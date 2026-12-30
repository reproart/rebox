import type { MqttStatus, PublishSource } from '@shared/reactions'
import { t } from 'i18next'
import { requestToolApproval } from '@/packages/mcp/approval'
import platform from '@/platform'
import type { MqttAccess } from '../model-calls/toolsets/mqtt'

/**
 * The MQTT tools' way to the main process, and whether to offer them at all: while connected and some topic is
 * allowed. The state is kept here from the main process's status events (see initMqttStatus), so building a
 * request's tools needs no round trip.
 */

let status: MqttStatus | undefined
let watching = false

export function initMqttStatus() {
  if (watching || platform.type !== 'desktop' || !window.electronAPI?.onReactionsStatus) return
  watching = true
  void window.electronAPI
    .invoke('reactions:status')
    .then((s) => {
      status = s as MqttStatus
    })
    .catch(() => undefined)
  window.electronAPI.onReactionsStatus((s) => {
    status = s
  })
}

export const mqttToolsAvailable = () => status?.state === 'connected' && status.canPublish === true

const invoke = <T>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

export function mqttAccess(source: PublishSource, from?: string): MqttAccess {
  return {
    source,
    from,
    publish: (req) => invoke('mqtt:publish', req),
    read: (topic) => invoke('mqtt:read', topic),
    confirm: async (what, signal) => {
      if (source !== 'chat') return false
      const decision = await requestToolApproval({
        serverId: 'mqtt',
        serverName: 'MQTT',
        toolName: 'mqtt_publish',
        toolTitle: t('Publish an MQTT message') ?? undefined,
        args: { topic: what.topic, message: what.payload, ...(what.retain ? { retain: 'yes' } : {}) },
        readOnly: false,
        noAlways: true,
        abortSignal: signal,
      })
      return decision === 'allow'
    },
  }
}
