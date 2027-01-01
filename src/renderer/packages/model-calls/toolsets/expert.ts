import type { ModelInterface } from '@shared/models/types'
import type { Settings } from '@shared/types'
import { getModelSettings } from '@shared/utils/model_settings'
import { type ModelMessage, tool } from 'ai'
import { z } from 'zod'
import { createModel } from '@/adapters'
import { requestToolApproval } from '@/packages/mcp/approval'
import { helperMeter, type Meter } from '@/packages/spending'
import { settingsStore } from '@/stores/settingsStore'

/**
 * ask_expert: the chat model (or the sub-agent) consults a stronger model. The expert gets no
 * conversation, only the question and the context the asking model prepared, answers with high
 * reasoning and without tools. Guarded by a per-answer and a per-day limit, and optionally by the
 * approval dialog (to see what leaves the computer when the expert is a cloud model).
 */

export const EXPERT_SERVER_ID = 'rebox-expert'
export const EXPERT_CALLS_PER_ANSWER = 3
export const DEFAULT_EXPERT_CALLS_PER_DAY = 20

const EXPERT_SYSTEM_PROMPT = `You are an expert consultant. Another AI assistant asks you for help with a question from its work with a user. You do not see their conversation: only the question and the context in this message.
Answer precisely and to the point: the answer first, then the reasoning that matters. If you check a draft, say what is right and what is wrong and how to fix it. Say clearly what you are not sure about and what information is missing. Answer in the language of the question.`

const DAY_MS = 24 * 60 * 60 * 1000
const CALLS_KEY = 'rebox.expert.calls'

/** Timestamps of the expert calls of the last 24 hours (kept in this browser profile) */
function recentCalls(now = Date.now()): number[] {
  try {
    const list = JSON.parse(localStorage.getItem(CALLS_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((t): t is number => typeof t === 'number' && now - t < DAY_MS) : []
  } catch {
    return []
  }
}

function recordCall(now = Date.now()) {
  try {
    localStorage.setItem(CALLS_KEY, JSON.stringify([...recentCalls(now), now]))
  } catch {
    // no storage: the daily limit is not enforced, the per-answer one still is
  }
}

export function expertDisplayName(settings: Settings): string | null {
  const ref = settings.expertModel
  if (!ref?.provider || !ref.model) return null
  const provider = settings.providers?.[ref.provider]
  const nickname = provider?.models?.find((m) => m.modelId === ref.model)?.nickname
  return nickname || ref.model
}

async function askExpert(
  settings: Settings,
  input: { question: string; context?: string },
  signal?: AbortSignal,
  meter?: Meter
): Promise<string> {
  const ref = settings.expertModel
  if (!ref) throw new Error('No expert model is set')
  const model: ModelInterface = await createModel(
    getModelSettings(settings, ref.provider, ref.model),
    undefined,
    helperMeter(meter)
  )
  const user = input.context ? `${input.question}\n\n<context>\n${input.context}\n</context>` : input.question
  const messages: ModelMessage[] = model.isSupportSystemMessage()
    ? [
        { role: 'system', content: EXPERT_SYSTEM_PROMPT },
        { role: 'user', content: user },
      ]
    : [{ role: 'user', content: `${EXPERT_SYSTEM_PROMPT}\n\n${user}` }]
  const result = await model.chat(messages, { signal, thinkingLevel: 'high' })
  const text = (result.contentParts ?? [])
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('')
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

/** The ask_expert tool, or null when no expert model is set or the model cannot call tools */
export function getExpertToolSet(model: ModelInterface, meter?: Meter) {
  const settings = settingsStore.getState().getSettings()
  const name = expertDisplayName(settings)
  if (!name || !model.isSupportToolUse()) return null
  const maxPerDay = settings.expert?.maxCallsPerDay ?? DEFAULT_EXPERT_CALLS_PER_DAY
  let callsThisAnswer = 0

  const description = `

## Expert
ask_expert consults a stronger model (${name}) that has knowledge, not fresh data. Use it when you are unsure, when a mistake would be costly (a non-trivial conclusion, calculation or code), when the task is beyond you, and always when the user asks. Not for what you can answer reliably yourself. It does NOT see this conversation, its tools or files: put everything it needs into the call (the question, the data, your draft answer). At most ${EXPERT_CALLS_PER_ANSWER} calls per answer; tell the user what it said when that affects your answer.`

  const tools = {
    ask_expert: tool({
      description: 'Ask a stronger model for advice or a check.',
      inputSchema: z.object({
        question: z.string().describe('The question or what to check, self-contained'),
        context: z
          .string()
          .optional()
          .describe('Everything the expert needs: data, code, text, your draft answer and what you are unsure about'),
      }),
      execute: async (input: { question: string; context?: string }, options?: { abortSignal?: AbortSignal }) => {
        const current = settingsStore.getState().getSettings()
        if (callsThisAnswer >= EXPERT_CALLS_PER_ANSWER) {
          return { error: `The expert can be asked at most ${EXPERT_CALLS_PER_ANSWER} times per answer.` }
        }
        const limit = current.expert?.maxCallsPerDay ?? maxPerDay
        if (limit > 0 && recentCalls().length >= limit) {
          return {
            error: `The daily limit of expert calls (${limit} in 24 hours) is reached. Tell the user; it can be changed in Settings → Default Models.`,
          }
        }
        if (current.expert?.confirm) {
          const decision = await requestToolApproval({
            serverId: EXPERT_SERVER_ID,
            serverName: name,
            toolName: 'ask_expert',
            args: input,
            readOnly: false,
            abortSignal: options?.abortSignal,
          })
          if (decision === 'deny') {
            return { error: 'The user did not allow this question to be sent to the expert. Do not retry it.' }
          }
        }
        callsThisAnswer++
        recordCall()
        const answer = await askExpert(current, input, options?.abortSignal, meter)
        return { expert: name, answer: answer || '(the expert returned an empty answer)' }
      },
    }),
  }
  return { description, tools }
}
