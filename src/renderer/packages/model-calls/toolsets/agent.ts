import type { ModelInterface } from '@shared/models/types'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { CopilotDetail } from '@shared/types'
import { getModelSettings } from '@shared/utils/model_settings'
import { type ModelMessage, type ToolSet, tool } from 'ai'
import { z } from 'zod'
import { createModel } from '@/adapters'
import storage, { StorageKey } from '@/storage'
import { helperMeter, type Meter } from '@/packages/spending'
import { settingsStore } from '@/stores/settingsStore'
import { formatNow } from '@/packages/model-calls/tail-context'
import { composeWorkingRules } from '../working-rules'

/**
 * delegate_task: the chat hands a bulky, self-contained task to a sub-agent that starts with a clean
 * context (no conversation), works with the chat's tools in its own step loop and returns only a
 * report. The chat's context gets one tool call instead of every file and search result. The step
 * log goes to the tool card (under TOOL_RESULT_UI_KEY), never to a model.
 */

export const AGENT_MAX_STEPS = 25
const PROGRESS_INTERVAL_MS = 400
const LOG_RESULT_CHARS = 2000
const LOG_TOTAL_CHARS = 40_000

export interface AgentStep {
  tool: string
  /** short form of the arguments */
  detail: string
  state: 'running' | 'ok' | 'error'
}

export interface AgentRunUi {
  status: 'running' | 'done' | 'error'
  model: string
  steps: AgentStep[]
  /** the agent's current text (its final report once done) */
  text?: string
  /** second pass only: the answer that was checked, kept for the chat window */
  draft?: string
}

export interface AgentResult {
  report?: string
  error?: string
  [TOOL_RESULT_UI_KEY]: AgentRunUi
}

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return String(value)
  }
}

/** A long absolute path as its last two parts: "…/notes/meeting-01.md" */
function shortPath(value: string) {
  if (value.length <= 48 || /\s/.test(value) || !/^([a-z]:)?[\\/]/i.test(value)) return value
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : value
}

/** One line about a tool call: its string arguments, shortened */
export function describeArgs(args: unknown): string {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    return clip(
      Object.values(args)
        .map((v) => (typeof v === 'string' ? shortPath(v.split('\n')[0]) : stringify(v)))
        .filter(Boolean)
        .join(' · '),
      120
    )
  }
  return clip(stringify(args), 120)
}

/** The prompt of the copilot chosen in Settings → Default Models → Agent instructions, if it still exists */
async function agentCopilotPrompt(): Promise<string> {
  const id = settingsStore.getState().getSettings().agentCopilotId
  if (!id) return ''
  const copilots = await storage.getItem<CopilotDetail[]>(StorageKey.MyCopilots, []).catch(() => [])
  return copilots.find((c) => c.id === id)?.prompt?.trim() ?? ''
}

/** The role of the second pass: a fresh reviewer that must check against sources, not re-think */
const REVIEWER_PREAMBLE = `You are a fresh reviewer. Another assistant wrote a draft answer to a user's request. You see the request and the draft, but not how the draft was produced.
Check the draft. For every claim that matters (a fact, a number, a name, a date, a quotation, what some code or file does, a conclusion), verify it against a primary source with your tools: open the page, read the file, run the search, run the code. Do not trust the draft, and do not "verify" by reasoning alone; if you cannot reach a source, say the claim is unverified. Also look for what the draft got wrong or left out that the request needs.
Do not rewrite the answer. Reply with a report in this form:
1. Checked: each claim, then "confirmed", "wrong" or "unverified", with the evidence (a short quote, file and line, URL).
2. Corrections: what must change in the answer. Only what you have evidence for.
3. Missing: important points the draft does not have.
Nobody will answer questions: if something is unclear, make a reasonable assumption and say so. Be exact and short.`

function systemPrompt(toolInstructions: string, copilotPrompt: string, toolNames: string[], reviewer = false) {
  const composed = settingsStore.getState().getSettings().workingRules !== false ? composeWorkingRules(toolNames) : ''
  const rules = composed ? `${composed}\n\n` : ''
  if (reviewer) {
    return `${rules}${REVIEWER_PREAMBLE}
You have at most ${AGENT_MAX_STEPS} steps; plan your tool calls accordingly.
${toolInstructions}`
  }
  const extra = copilotPrompt ? `\n\n## Instructions from the user for this agent\n${copilotPrompt}` : ''
  return `${rules}You are a worker agent. Another assistant gave you a task: do it on your own with the tools, step by step, then reply with a final report. Nobody will answer questions: if something is unclear, make a reasonable assumption and say so in the report.
The report is the only thing the assistant will see, so make it complete and exact: the findings with exact data (file paths, line numbers, numbers, names, short quotes), what you changed if anything, and what you could not find or do. No preamble. Keep it as short as the task allows.
You have at most ${AGENT_MAX_STEPS} steps; plan your tool calls accordingly.
${toolInstructions}${extra}`
}

function agentModel(chatModel: ModelInterface, sameModel = false): Promise<ModelInterface> {
  if (sameModel) return Promise.resolve(chatModel)
  const settings = settingsStore.getState().getSettings()
  const ref = settings.agentModel
  if (!ref?.provider || !ref.model) return Promise.resolve(chatModel)
  return createModel(getModelSettings(settings, ref.provider, ref.model))
}

/**
 * Runs the agent, yielding its progress; the last value is the result. A run that ends without a
 * report (out of steps) gets one more call, without tools, to write it from the step log.
 */
export async function* runAgent(
  chatModel: ModelInterface,
  tools: ToolSet,
  toolInstructions: string,
  input: { task: string; context?: string },
  signal?: AbortSignal,
  /** `reviewer`: the second pass, which runs on the chat model itself and also works without tool use */
  options?: { reviewer?: boolean; meter?: Meter }
): AsyncGenerator<AgentResult> {
  const reviewer = options?.reviewer === true
  const meter = helperMeter(options?.meter)
  const ui: AgentRunUi = { status: 'running', model: '', steps: [] }
  const snapshot = (): AgentResult => ({ [TOOL_RESULT_UI_KEY]: { ...ui, steps: ui.steps.map((s) => ({ ...s })) } })
  let model: ModelInterface
  try {
    model = await agentModel(chatModel, reviewer)
  } catch (err) {
    const error = `The agent model is not available: ${err instanceof Error ? err.message : String(err)}`
    yield { error, [TOOL_RESULT_UI_KEY]: { ...ui, status: 'error', text: error } }
    return
  }
  ui.model = model.modelId
  const useTools = model.isSupportToolUse() && Object.keys(tools).length > 0
  if (!model.isSupportToolUse() && !reviewer) {
    const error = `The agent model ${model.modelId} cannot use tools. Choose another one in Settings → Default Models.`
    yield { error, [TOOL_RESULT_UI_KEY]: { ...ui, status: 'error', text: error } }
    return
  }
  yield snapshot()

  // the context first and the task last: agents that are handed the same context in parallel then start with the same
  // text, and a provider's prompt cache reaches through it (the task is what differs between them)
  // ...and the date at the very end: in the system prompt it would end the cache of all agents with every new day
  const today = `\n\nCurrent date: ${formatNow().split(' ').slice(0, 2).join(' ')}`
  const task = (input.context ? `<context>\n${input.context}\n</context>\n\n${input.task}` : input.task) + today
  const system = systemPrompt(
    toolInstructions,
    reviewer ? '' : await agentCopilotPrompt(),
    Object.keys(tools),
    reviewer
  )
  const messages: ModelMessage[] = model.isSupportSystemMessage()
    ? [
        { role: 'system', content: system },
        { role: 'user', content: task },
      ]
    : [{ role: 'user', content: `${system}\n\n${task}` }]

  const byCallId = new Map<string, AgentStep>()
  const log: string[] = []
  let logChars = 0
  let text = ''
  let lastYield = 0

  try {
    // the chat it works for: its steps find the provider's cache by it
    const sessionId = (meter as { sessionId?: string } | undefined)?.sessionId
    const common = { signal, meter, ...(sessionId ? { sessionId } : {}) }
    const streamOptions = useTools ? { ...common, tools, maxSteps: AGENT_MAX_STEPS } : common
    for await (const chunk of model.chatStream(messages, streamOptions)) {
      let changed = false
      switch (chunk.type) {
        case 'text-delta':
          text += chunk.text
          break
        case 'tool-call': {
          // text before a tool call is the agent thinking aloud, not the report
          text = ''
          const step: AgentStep = { tool: chunk.toolName, detail: describeArgs(chunk.input), state: 'running' }
          byCallId.set(chunk.toolCallId, step)
          ui.steps.push(step)
          changed = true
          break
        }
        case 'tool-result': {
          if ('preliminary' in chunk && chunk.preliminary) break
          const step = byCallId.get(chunk.toolCallId)
          if (step) step.state = 'ok'
          if (logChars < LOG_TOTAL_CHARS) {
            const entry = `${chunk.toolName}(${describeArgs(chunk.input)}) → ${clip(stringify(chunk.output), LOG_RESULT_CHARS)}`
            log.push(entry)
            logChars += entry.length
          }
          changed = true
          break
        }
        case 'tool-error': {
          const step = byCallId.get(chunk.toolCallId)
          if (step) step.state = 'error'
          log.push(`${chunk.toolName}(${describeArgs(chunk.input)}) → error: ${stringify(chunk.error)}`)
          changed = true
          break
        }
      }
      if (changed || Date.now() - lastYield > PROGRESS_INTERVAL_MS) {
        ui.text = text
        lastYield = Date.now()
        yield snapshot()
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err
    const error = `The ${reviewer ? 'check' : 'agent'} failed: ${err instanceof Error ? err.message : String(err)}`
    ui.status = 'error'
    ui.text = error
    yield { error, [TOOL_RESULT_UI_KEY]: { ...ui } }
    return
  }

  let report = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  if (!report) {
    // out of steps before a report: write one from what was done
    try {
      const result = await model.chat(
        [
          ...messages,
          {
            role: 'user',
            content: `You ran out of steps. Here is what you did:\n${log.join('\n')}\n\nWrite the final report now from these results, and say what is left undone.`,
          },
        ],
        { signal, meter }
      )
      report = (result.contentParts ?? [])
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('')
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .trim()
    } catch (err) {
      if (signal?.aborted) throw err
    }
  }
  if (!report) report = '(The agent finished without a report.)'
  ui.status = 'done'
  ui.text = report
  yield { report, [TOOL_RESULT_UI_KEY]: { ...ui, steps: ui.steps.map((s) => ({ ...s })) } }
}

/** delegate_task over the given tools; null when there is nothing worth delegating to */
export function getAgentToolSet(chatModel: ModelInterface, tools: ToolSet, toolInstructions: string, meter?: Meter) {
  // the expert, a calculator or re-reading results is no reason for an agent: it needs tools that bring in data
  const helpers = new Set(['ask_expert', 'calculate', 'read_tool_result'])
  const working = Object.keys(tools).filter((name) => !helpers.has(name))
  if (working.length === 0 || !chatModel.isSupportToolUse()) return null

  const description = `

## Agent
delegate_task hands bulky, self-contained work (many files or searches) to an agent with the same tools: it works in a clean context and returns only a report, so yours stays small. Do small things (one file, one search) yourself; delegate independent tasks in parallel. The agent does NOT see this conversation: put the paths, the goal and the report format you need into the task.`

  return {
    description,
    tools: {
      delegate_task: tool({
        description: 'Hand a self-contained task to an agent with a clean context; returns its report.',
        inputSchema: z.object({
          task: z.string().describe('What to do and what to report back, self-contained'),
          context: z.string().optional().describe('Anything else the agent needs: paths, names, data, constraints'),
        }),
        execute: (input: { task: string; context?: string }, options?: { abortSignal?: AbortSignal }) =>
          runAgent(chatModel, tools, toolInstructions, input, options?.abortSignal, { meter }),
        toModelOutput: ({ output }) => {
          const result = output as AgentResult | undefined
          return result?.error
            ? { type: 'error-text', value: result.error }
            : { type: 'text', value: result?.report ?? '(no report)' }
        },
      }),
    },
  }
}
