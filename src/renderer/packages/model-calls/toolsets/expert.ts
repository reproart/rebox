import type { ModelInterface } from '@shared/models/types'
import type { Settings } from '@shared/types'
import { getModelSettings } from '@shared/utils/model_settings'
import { type ModelMessage, tool } from 'ai'
import { z } from 'zod'
import { createModel } from '@/adapters'
import { requestToolApproval } from '@/packages/mcp/approval'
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
  signal?: AbortSignal
): Promise<string> {
  const ref = settings.expertModel
  if (!ref) throw new Error('No expert model is set')
  const model: ModelInterface = await createModel(getModelSettings(settings, ref.provider, ref.model))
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
export function getExpertToolSet(model: ModelInterface) {
  const settings = settingsStore.getState().getSettings()
  const name = expertDisplayName(settings)
  if (!name || !model.isSupportToolUse()) return null
  const maxPerDay = settings.expert?.maxCallsPerDay ?? DEFAULT_EXPERT_CALLS_PER_DAY
  let callsThisAnswer = 0

  const description = `

## Expert
You can consult a stronger model (${name}) with ask_expert: when you are not sure of an answer, to verify a non-trivial conclusion, calculation or piece of code, or when the task is beyond you. Also when the user asks you to consult the expert. The expert does NOT see this conversation, its tools or files: put into the call everything it needs (the question, the relevant data, code or text, your draft answer). Do not ask about things you can answer reliably yourself; at most ${EXPERT_CALLS_PER_ANSWER} calls per answer. Tell the user what the expert said when it matters for your answer.`

  const tools = {
    ask_expert: tool({
      description: `Ask a stronger model (${name}) for advice or for a check. It sees only what you send: the question and the context. It answers with careful reasoning, which can take a while.`,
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
        const answer = await askExpert(current, input, options?.abortSignal)
        return { expert: name, answer: answer || '(the expert returned an empty answer)' }
      },
    }),
  }
  return { description, tools }
}
