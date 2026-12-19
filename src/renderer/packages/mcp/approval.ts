import NiceModal from '@ebay/nice-modal-react'
import { settingsStore } from '@/stores/settingsStore'

export const MCP_TOOL_APPROVAL_MODAL_ID = 'mcp-tool-approval'

export interface ToolApprovalRequest {
  serverId: string
  serverName: string
  toolName: string
  toolTitle?: string
  args: unknown
  /** The server annotates this tool as read-only (readOnlyHint) */
  readOnly: boolean
  /** the dialog has no "Always allow" (a decision that must be made each time, or by a switch of its own) */
  noAlways?: boolean
  abortSignal?: AbortSignal
}

/** What the approval dialog resolves with */
export type ToolApprovalChoice = 'allow-once' | 'allow-always' | 'allow-server' | 'deny'

export type ToolApprovalDecision = 'allow' | 'deny'

type ApprovalPolicy = {
  allowedTools?: Record<string, string[]>
  autoApproveReadOnly?: boolean
  /** the user's own servers (the built-in ones are not in this list) */
  servers?: { id: string }[]
  trustedServers?: string[]
  autoApproveAll?: boolean
}

/** A server the user added themselves: only those can be trusted as a whole */
export function isCustomServer(policy: Pick<ApprovalPolicy, 'servers'>, serverId: string): boolean {
  return !!policy.servers?.some((s) => s.id === serverId)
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
  // the user's own servers: trusted one by one, or all at once (the built-in servers ask in their own way)
  if (
    isCustomServer(policy, request.serverId) &&
    (policy.autoApproveAll || policy.trustedServers?.includes(request.serverId))
  ) {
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

/** "Allow all tools of this server": from now on none of them asks */
export function trustServer(serverId: string) {
  settingsStore.getState().setSettings((draft) => {
    if (!isCustomServer(draft.mcp, serverId)) return
    const list = draft.mcp.trustedServers ?? []
    if (!list.includes(serverId)) draft.mcp.trustedServers = [...list, serverId]
  })
}

export function untrustServer(serverId: string) {
  settingsStore.getState().setSettings((draft) => {
    draft.mcp.trustedServers = (draft.mcp.trustedServers ?? []).filter((id) => id !== serverId)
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
    if (!request.noAlways && getPolicyDecision(settingsStore.getState().mcp, request) === 'allow') return 'allow-once'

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
        noAlways: request.noAlways,
        // one answer for every tool of the server: only for the user's own servers
        canTrustServer: !request.noAlways && isCustomServer(settingsStore.getState().mcp, request.serverId),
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
  const policyDecision = request.noAlways ? null : getPolicyDecision(settingsStore.getState().mcp, request)
  if (policyDecision) return policyDecision

  const choice = await askUser(request)
  if (choice === 'allow-always' && !request.noAlways) {
    allowToolAlways(request.serverId, request.toolName)
  }
  if (choice === 'allow-server' && !request.noAlways) {
    trustServer(request.serverId)
  }
  return choice === 'deny' ? 'deny' : 'allow'
}
