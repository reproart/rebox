import type { Meter } from '@/packages/spending'
import type { ModelInterface } from '@shared/models/types'
import { isSecondPassPart } from '@shared/second-pass'
import type { Message, MessageContentParts } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import type { ToolSet } from 'ai'
import { type AgentResult, runAgent } from './toolsets/agent'

/**
 * Second pass (see shared/second-pass.ts): a fresh run of the same model checks the draft against
 * sources, then the chat model writes the final answer from its report. This file prepares what the
 * reviewer is given and what the chat model is told afterwards.
 */

/** Tools the reviewer must not have: another agent, and anything about this conversation */
const NOT_FOR_REVIEWER = new Set(['delegate_task'])
const RECENT_MESSAGES = 6
const RECENT_CHARS = 1500
const DRAFT_MAX_CHARS = 60_000
const REPORT_MAX_CHARS = 14_000

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

function strip(text: string) {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
}

/** The answer text of the reply: the text after its last tool call (what the user reads as the answer) */
export function splitDraft(parts: MessageContentParts): { text: string; indexes: number[] } {
  const lastTool = parts.map((p) => p.type).lastIndexOf('tool-call')
  const indexes: number[] = []
  let text = ''
  parts.forEach((p, i) => {
    if (i > lastTool && p.type === 'text') {
      indexes.push(i)
      text += p.text
    }
  })
  return { text: strip(text), indexes }
}

/** What the reviewer is given: the request, the conversation just before it, and the draft */
export function buildReviewInput(history: Message[], draft: string): { task: string; context: string } {
  const visible = history.filter((m) => m.role !== 'system' && !m.isSummary && !m.generating)
  const lastUser = [...visible].reverse().find((m) => m.role === 'user')
  const request = lastUser ? getMessageText(lastUser, false, false).trim() : ''
  const before = lastUser ? visible.slice(0, visible.indexOf(lastUser)).slice(-RECENT_MESSAGES) : []
  const recent = before
    .map((m) => `${m.role}: ${clip(strip(getMessageText(m, false, false)), RECENT_CHARS)}`)
    .filter((line) => line.length > 12)
    .join('\n\n')
  const files = (lastUser?.files ?? []).map((f) => f.name)
  const links = (lastUser?.links ?? []).map((l) => l.url)
  const attached = [...files.map((n) => `file: ${n}`), ...links.map((u) => `link: ${u}`)]

  const context = [
    recent ? `<earlier_conversation>\n${recent}\n</earlier_conversation>` : '',
    `<user_request>\n${request || '(the request had no text)'}\n</user_request>`,
    attached.length ? `<attached_to_the_request>\n${attached.join('\n')}\n</attached_to_the_request>` : '',
    `<draft_answer>\n${clip(draft, DRAFT_MAX_CHARS)}\n</draft_answer>`,
  ]
    .filter(Boolean)
    .join('\n\n')

  return {
    task: "Check the draft answer to the user's request below, as described in your role. The request, the draft and, if any, the earlier conversation are in the context.",
    context,
  }
}

/** What the chat model is told after the check, to write the final answer */
export function buildFollowUp(report: string): string {
  return `A fresh reviewer checked your draft, working from the user's request and your draft only (it did not see your reasoning), against the sources, with tools. Its report:

<review_report>
${clip(report, REPORT_MAX_CHARS)}
</review_report>

Write the final answer to the user now. It replaces your draft, so it must be complete and stand on its own.
- Apply the corrections the report supports with evidence (a quote, a file, a link). Keep what it confirmed.
- Add what it found missing if the request needs it.
- Do not apply a correction that has no evidence or that you can show to be wrong; say so in one short line instead.
- Claims it could not verify: keep them only if they matter, and say they are unverified.
- If the check changed something important, end with one short line saying what changed ("Checked: …"), in the user's language.`
}

/** Tools and instructions for the reviewer, from what the chat gave its own sub-agent */
export function reviewerTools(agentTools: ToolSet): ToolSet {
  const tools: ToolSet = {}
  for (const [name, t] of Object.entries(agentTools)) if (!NOT_FOR_REVIEWER.has(name)) tools[name] = t
  return tools
}

export function runSecondPass(
  model: ModelInterface,
  agentTools: ToolSet,
  agentInstructions: string,
  history: Message[],
  draft: string,
  signal?: AbortSignal,
  meter?: Meter
): AsyncGenerator<AgentResult> {
  const { task, context } = buildReviewInput(history, draft)
  return runAgent(model, reviewerTools(agentTools), agentInstructions, { task, context }, signal, {
    reviewer: true,
    meter,
  })
}

export { isSecondPassPart }
