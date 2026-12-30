import { CORE_SERVER_ID } from '@shared/artifacts'
import { reactionsApi } from '@/hooks/useReactions'
import { requestToolApproval } from '@/packages/mcp/approval'
import { settingsStore } from '@/stores/settingsStore'
import type { ReactionsAccess } from '../model-calls/toolsets/reactions'

/** When the model's reactions were made in this run of the app, for the autopilot's hourly limit */
const madeAt: number[] = []

/** Core's reaction tools over the main process's reactions, asking the user unless the autopilot is on */
export function reactionsAccess(): ReactionsAccess {
  const autopilot = () => settingsStore.getState().mcp.coreAutopilot === true
  return {
    list: reactionsApi.list,
    status: async () => {
      const [status, mqtt] = await Promise.all([reactionsApi.status(), reactionsApi.mqtt()])
      return { ...status, publishAllowed: mqtt.publishAllowed }
    },
    test: reactionsApi.test,
    save: reactionsApi.save,
    setEnabled: reactionsApi.setEnabled,
    remove: reactionsApi.remove,
    autopilot,
    madeLastHour: () => madeAt.filter((at) => at > Date.now() - 3_600_000).length,
    noteMade: () => {
      madeAt.push(Date.now())
    },
    confirm: async (what, input, signal) => {
      if (autopilot()) return true
      const to = [
        input.delivery?.telegram ? 'Telegram' : '',
        input.delivery?.notify ? 'notification' : '',
        input.delivery?.mqttTopic ? `MQTT ${input.delivery.mqttTopic}` : '',
      ].filter(Boolean)
      const decision = await requestToolApproval({
        serverId: CORE_SERVER_ID,
        serverName: 'Core',
        toolName: what === 'create' ? 'reaction_create' : 'reaction_update',
        toolTitle: what === 'create' ? 'Make a reaction to events' : 'Change a reaction to events',
        args: {
          name: input.name,
          topic: input.topic,
          ...(input.reads?.length ? { 'also reads': input.reads.join(', ') } : {}),
          'sends to': to.join(', ') || 'nowhere (shown on the Tasks page)',
          ...(input.pre ? { 'pre script': input.pre } : {}),
          ...(input.prompt ? { 'model prompt': input.prompt } : {}),
          ...(input.post ? { 'post script': input.post } : {}),
          ...(input.cooldown ? { 'pause, s': String(input.cooldown) } : {}),
        },
        readOnly: false,
        noAlways: true,
        abortSignal: signal,
      })
      return decision === 'allow'
    },
  }
}
