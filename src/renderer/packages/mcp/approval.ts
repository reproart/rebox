import NiceModal from '@ebay/nice-modal-react'
import { settingsStore } from '@/stores/settingsStore'

export const MCP_TOOL_APPROVAL_MODAL_ID = 'mcp-tool-approval'

/**
 * Scripts from skills go through the same dialog: the "server" is the skill, the "tool" the script,
 * so "Always allow" covers one script of one skill.
 */
export const SKILL_SCRIPT_SERVER_PREFIX = 'rebox-skill:'
export const isSkillScriptServer = (serverId: string | undefined) => !!serverId?.startsWith(SKILL_SCRIPT_SERVER_PREFIX)

export interface ToolApprovalRequest {
  serverId: string
  serverName: string
  toolName: string
  toolTitle?: string
  args: unknown
  /** The server annotates this tool as read-only (readOnlyHint) */
  readOnly: boolean
  abortSignal?: AbortSignal
}

/** What the approval dialog resolves with */
export type ToolApprovalChoice = 'allow-once' | 'allow-always' | 'deny'

export type ToolApprovalDecision = 'allow' | 'deny'

type ApprovalPolicy = {
  allowedTools?: Record<string, string[]>
  autoApproveReadOnly?: boolean
}

/** Decides without asking when possible; returns null when the user has to be asked. */
export function getPolicyDecision(
  policy: ApprovalPolicy,
  request: Pick<ToolApprovalRequest, 'serverId' | 'toolName' | 'readOnly'>
): ToolApprovalDecision | null {
  if (policy.allowedTools?.[request.serverId]?.includes(request.toolName)) {
    return 'allow'
  }
  if (request.readOnly && policy.autoApproveReadOnly !== false) {
    return 'allow'
  }
  return null
}

const MAX_ARGS_PREVIEW = 4000

/** JSON with newline escapes shown as line breaks (an escaped backslash stays as it is) */
function readableJson(value: unknown): string {
  let text: string
  try {
    text = JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.replace(/(?<!\\)((?:\\\\)*)\\n/g, '$1\n')
}

/**
 * Tool arguments for the approval dialog, written to be read: each top-level argument on its own,
 * text arguments as they are (a script or a file's content reads as code, not as an escaped JSON
 * string), other values as JSON.
 */
export function formatToolArgs(args: unknown): string {
  const text =
    args && typeof args === 'object' && !Array.isArray(args)
      ? Object.entries(args)
          .map(([key, value]) =>
            typeof value === 'string'
              ? value.includes('\n')
                ? `${key}:\n${value}`
                : `${key}: ${value}`
              : `${key}: ${readableJson(value)}`
          )
          .join('\n\n')
      : readableJson(args ?? {})
  return text.length > MAX_ARGS_PREVIEW ? `${text.slice(0, MAX_ARGS_PREVIEW)}\n…` : text
}

/** Result returned to the model instead of running the tool (MCP CallToolResult shape). */
export function toolDeniedResult() {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: 'The user denied this tool call. Do not retry it; continue without it or ask the user how to proceed.',
      },
    ],
  }
}

export function allowToolAlways(serverId: string, toolName: string) {
  settingsStore.getState().setSettings((draft) => {
    const allowed = draft.mcp.allowedTools ?? {}
    const list = allowed[serverId] ?? []
    if (!list.includes(toolName)) {
      allowed[serverId] = [...list, toolName]
    }
    draft.mcp.allowedTools = allowed
  })
}

export function revokeAllowedTool(serverId: string, toolName: string) {
  settingsStore.getState().setSettings((draft) => {
    const list = draft.mcp.allowedTools?.[serverId]
    if (!list) return
    const next = list.filter((name) => name !== toolName)
    if (next.length > 0) {
      draft.mcp.allowedTools![serverId] = next
    } else {
      delete draft.mcp.allowedTools![serverId]
    }
  })
}

// One dialog at a time: parallel tool calls are asked about in order.
let queue: Promise<unknown> = Promise.resolve()

function askUser(request: ToolApprovalRequest): Promise<ToolApprovalChoice> {
  const run = async (): Promise<ToolApprovalChoice> => {
    const { abortSignal } = request
    if (abortSignal?.aborted) return 'deny'
    // Another dialog in the queue may have just allowed this tool for good
    if (getPolicyDecision(settingsStore.getState().mcp, request) === 'allow') return 'allow-once'

    let onAbort: (() => void) | undefined
    const aborted = new Promise<ToolApprovalChoice>((resolve) => {
      onAbort = () => {
        void NiceModal.hide(MCP_TOOL_APPROVAL_MODAL_ID)
        resolve('deny')
      }
      abortSignal?.addEventListener('abort', onAbort, { once: true })
    })
    try {
      const shown = NiceModal.show(MCP_TOOL_APPROVAL_MODAL_ID, {
        serverId: request.serverId,
        serverName: request.serverName,
        toolName: request.toolName,
        toolTitle: request.toolTitle,
        args: request.args,
      }) as Promise<ToolApprovalChoice | undefined>
      const choice = await Promise.race([shown, aborted])
      return choice ?? 'deny'
    } finally {
      if (onAbort) abortSignal?.removeEventListener('abort', onAbort)
    }
  }
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}

export async function requestToolApproval(request: ToolApprovalRequest): Promise<ToolApprovalDecision> {
  const policyDecision = getPolicyDecision(settingsStore.getState().mcp, request)
  if (policyDecision) return policyDecision

  const choice = await askUser(request)
  if (choice === 'allow-always') {
    allowToolAlways(request.serverId, request.toolName)
  }
  return choice === 'deny' ? 'deny' : 'allow'
}
