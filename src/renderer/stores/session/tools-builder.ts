import { getCompactedHistory } from '@shared/chat-history'
import type { ModelInterface } from '@shared/models/types'
import type { CompactionPoint, KnowledgeBase, Message } from '@shared/types'
import type { SkillInfo } from '@shared/types/skills'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'
import { requestToolApproval, SKILL_SCRIPT_SERVER_PREFIX } from '@/packages/mcp/approval'
import { mcpController } from '@/packages/mcp/controller'
import { getAgentToolSet } from '@/packages/model-calls/toolsets/agent'
import { getCalculateToolSet } from '@/packages/model-calls/toolsets/calculate'
import { getChatHistoryToolSet } from '@/packages/model-calls/toolsets/chat-history'
import { getExpertToolSet } from '@/packages/model-calls/toolsets/expert'
import fileToolSet from '@/packages/model-calls/toolsets/file'
import { getToolSet as getKBToolSet } from '@/packages/model-calls/toolsets/knowledge-base'
import sandboxToolSet from '@/packages/model-calls/toolsets/sandbox'
import { getToolSet as getSessionAttachmentRagToolSet } from '@/packages/model-calls/toolsets/session-attachment-rag'
import { addToolResultReading } from '@/packages/model-calls/toolsets/tool-results'
import { getToolSetDescription, parseLinkTool, webSearchTool } from '@/packages/model-calls/toolsets/web-search'
import { getZimToolSet, type SessionZimBook } from '@/packages/model-calls/toolsets/zim'
import { skillsController } from '@/packages/skills/controller'
import { PROVIDERS_WITH_PARSE_LINK } from '@/packages/web-search'
import * as settingActions from '@/stores/settingActions'
import { settingsStore } from '@/stores/settingsStore'

export interface BuildToolsOptions {
  webBrowsing: boolean
  knowledgeBase?: Pick<KnowledgeBase, 'id' | 'name'>
  /** ZIM books selected for the session (offline Wikipedia, MedlinePlus…) */
  zimBooks?: SessionZimBook[]
  messages: Message[]
  /**
   * The whole conversation (not only what is in the context) and its compaction points: when part
   * of it was compacted, the model gets tools to search and read those messages.
   */
  history?: { messages: Message[]; compactionPoints?: CompactionPoint[] }
  sandboxEnabled?: boolean
  enabledSkillNames?: string[]
}

export interface BuildToolsResult {
  tools: ToolSet
  instructions: string
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function getSessionAttachmentRagIds(messages: Message[]): number[] {
  return Array.from(
    new Set(
      messages.flatMap((message) =>
        (message.files ?? [])
          .filter(
            (file) =>
              file.ragMode === 'session-retrieval' &&
              file.sessionAttachmentAvailability !== 'blocked' &&
              typeof file.sessionAttachmentId === 'number'
          )
          .map((file) => file.sessionAttachmentId as number)
      )
    )
  )
}

export function generateSkillsXml(skills: SkillInfo[], toolUseSupported = false): string {
  const skillEntries = skills
    .map(
      (s) => `<skill>
  <name>${escapeXml(s.name)}</name>
  <description>${escapeXml(s.description)}</description>
</skill>`
    )
    .join('\n')

  const toolHint = toolUseSupported
    ? "\nWhen a task matches a skill's description, use the load_skill tool to load its full instructions before proceeding.\n"
    : '\n'

  return `
<available_skills>
${skillEntries}
</available_skills>
${toolHint}`
}

/**
 * Builds the tool set and instructions for a chat session based on model capabilities and session options.
 *
 * Returns tools only for features the model supports.
 * Returns instructions for the system prompt describing available toolsets.
 */
export async function buildToolsForSession(
  model: ModelInterface,
  options: BuildToolsOptions
): Promise<BuildToolsResult> {
  const { webBrowsing, knowledgeBase, zimBooks, messages, history, sandboxEnabled, enabledSkillNames } = options

  const hasInlineFileOrLink = messages.some(
    (m) => m.links?.length || m.files?.some((file) => file.ragMode !== 'session-retrieval')
  )
  const sessionAttachmentIds = getSessionAttachmentRagIds(messages)
  const needFileToolSet = hasInlineFileOrLink && model.isSupportToolUse('read-file')
  const needSessionAttachmentRagToolSet = sessionAttachmentIds.length > 0 && model.isSupportToolUse('read-file')
  const kbSupported = knowledgeBase && model.isSupportToolUse('knowledge-base')
  const webSupported = webBrowsing && model.isSupportToolUse('web-browsing')
  const searchProvider = settingActions.getExtensionSettings().webSearch.provider
  const includeParseLinkTool = webSupported && PROVIDERS_WITH_PARSE_LINK.has(searchProvider)

  let kbToolSet: Awaited<ReturnType<typeof getKBToolSet>> | null = null
  if (knowledgeBase && kbSupported) {
    try {
      kbToolSet = await getKBToolSet(knowledgeBase.id, knowledgeBase.name)
    } catch (err) {
      console.error('Failed to load knowledge base toolset:', err)
    }
  }

  let sessionAttachmentRagToolSet: Awaited<ReturnType<typeof getSessionAttachmentRagToolSet>> | null = null
  if (needSessionAttachmentRagToolSet) {
    try {
      sessionAttachmentRagToolSet = await getSessionAttachmentRagToolSet(sessionAttachmentIds)
    } catch (err) {
      console.error('Failed to load session attachment RAG toolset:', err)
    }
  }

  const zimFiles = settingsStore.getState().zimLibrary?.files ?? []
  const zimToolSet =
    zimBooks?.length && zimFiles.length && model.isSupportToolUse('knowledge-base')
      ? getZimToolSet(zimFiles, zimBooks)
      : null

  const compactedHistory =
    history && model.isSupportToolUse() ? getCompactedHistory(history.messages, history.compactionPoints) : null
  const chatHistoryToolSet = compactedHistory ? getChatHistoryToolSet(compactedHistory) : null

  const expertToolSet = getExpertToolSet(model)

  let instructions = ''
  if (chatHistoryToolSet) {
    instructions += chatHistoryToolSet.description
  }
  if (kbToolSet && kbSupported) {
    instructions += kbToolSet.description
  }
  if (zimToolSet) {
    instructions += zimToolSet.description
  }
  if (sessionAttachmentRagToolSet) {
    instructions += sessionAttachmentRagToolSet.description
  }
  if (needFileToolSet) {
    instructions += fileToolSet.description
  }
  if (webSupported) {
    instructions += getToolSetDescription({ includeParseLink: includeParseLinkTool })
  }
  if (sandboxEnabled) {
    instructions += sandboxToolSet.description
  }
  if (expertToolSet) {
    instructions += expertToolSet.description
  }

  let tools: ToolSet = {
    ...mcpController.getAvailableTools(),
  }

  if (webBrowsing && webSupported) {
    tools.web_search = webSearchTool
    // Inject parse_link based on the selected provider's declared capability.
    // Validation (Pro for build-in, API key for third parties) happens at execution time.
    if (includeParseLinkTool) {
      tools.parse_link = parseLinkTool
    }
  }

  if (chatHistoryToolSet) {
    tools = { ...tools, ...chatHistoryToolSet.tools }
  }

  if (expertToolSet) {
    tools = { ...tools, ...expertToolSet.tools }
  }

  if (kbToolSet && kbSupported) {
    tools = { ...tools, ...kbToolSet.tools }
  }

  if (zimToolSet) {
    tools = { ...tools, ...zimToolSet.tools }
  }

  if (sessionAttachmentRagToolSet) {
    tools = { ...tools, ...sessionAttachmentRagToolSet.tools }
  }

  if (needFileToolSet) {
    tools = { ...tools, ...fileToolSet.tools }
  }

  if (sandboxEnabled) {
    tools = { ...tools, ...sandboxToolSet.tools }
  }

  // Skills integration
  if (enabledSkillNames && enabledSkillNames.length > 0) {
    let allSkills: SkillInfo[] = []
    try {
      allSkills = await skillsController.discoverSkills()
    } catch (err) {
      console.error('Failed to discover skills:', err)
    }

    const enabledSkills = allSkills.filter((s) => enabledSkillNames.includes(s.name))

    if (enabledSkills.length > 0) {
      instructions += generateSkillsXml(enabledSkills, model.isSupportToolUse())

      if (model.isSupportToolUse()) {
        tools.load_skill = tool({
          description:
            "Load the full instructions of a skill by name. Call this when a task matches a skill's description from the available_skills list.",
          inputSchema: z.object({
            name: z.string().describe('The name of the skill to load'),
          }),
          execute: async (input: { name: string }) => {
            if (!enabledSkillNames.includes(input.name)) {
              return { error: `Skill "${input.name}" is not enabled for this session.` }
            }
            const result = await skillsController.loadSkill(input.name)
            if (!result) {
              return { error: `Skill "${input.name}" not found or could not be loaded.` }
            }
            return { instructions: result.body }
          },
        })

        tools.execute_skill_script = tool({
          description:
            "Execute a script from a skill's scripts directory. Use when a loaded skill references executable scripts.",
          inputSchema: z.object({
            skill_name: z.string().describe('The name of the skill'),
            script_name: z.string().describe('The script filename to execute'),
            arguments: z.array(z.string()).optional().describe('Optional arguments to pass to the script'),
          }),
          execute: async (
            input: { skill_name: string; script_name: string; arguments?: string[] },
            options?: { abortSignal?: AbortSignal }
          ) => {
            if (!enabledSkillNames.includes(input.skill_name)) {
              return {
                success: false,
                stdout: '',
                stderr: `Skill "${input.skill_name}" is not enabled.`,
                exitCode: null,
              }
            }
            // Rebox: the script is a program from the skill's author, run with the user's rights and no
            // sandbox, so the user approves each run (or "Always allow" for this script of this skill)
            const decision = await requestToolApproval({
              serverId: `${SKILL_SCRIPT_SERVER_PREFIX}${input.skill_name}`,
              serverName: `Skill "${input.skill_name}"`,
              toolName: input.script_name,
              args: { script: `scripts/${input.script_name}`, arguments: input.arguments ?? [] },
              readOnly: false,
              abortSignal: options?.abortSignal,
            })
            if (decision === 'deny') {
              return {
                success: false,
                stdout: '',
                stderr:
                  'The user did not allow this script to run. Do not retry it; continue without it or ask the user.',
                exitCode: null,
              }
            }
            const result = await skillsController.executeScript(input.skill_name, input.script_name, input.arguments)
            return result
          },
        })
      }
    }
  }

  // A code tool for exact calculations, unless the Files server's run_script is already here
  if (model.isSupportToolUse() && !Object.keys(tools).some((name) => name.endsWith('run_script'))) {
    const calculateToolSet = getCalculateToolSet()
    if (calculateToolSet) {
      instructions += calculateToolSet.description
      tools = { ...tools, ...calculateToolSet.tools }
    }
  }

  // Very large results reach the model cut; read_tool_result reads any saved result in full
  if (model.isSupportToolUse() && Object.keys(tools).length > 0) {
    const reading = addToolResultReading(tools, history?.messages ?? messages)
    tools = reading.tools
    instructions += reading.description
  }

  // The agent works with the same tools but without the conversation (so no chat history tools)
  const agentTools: ToolSet = { ...tools }
  for (const name of Object.keys(chatHistoryToolSet?.tools ?? {})) delete agentTools[name]
  const agentInstructions = chatHistoryToolSet ? instructions.replace(chatHistoryToolSet.description, '') : instructions
  const agentToolSet = getAgentToolSet(model, agentTools, agentInstructions)
  if (agentToolSet) {
    instructions += agentToolSet.description
    tools = { ...tools, ...agentToolSet.tools }
  }

  return { tools, instructions }
}
