/**
 * Tools Rebox adds itself that bring in no outside data and give no bulky results: arithmetic,
 * the conversation's own history, the expert's and the agent's reports. A chat with only these has
 * nothing to weigh sources about, and no large result to cut.
 */
const HELPER_TOOLS = new Set([
  'calculate',
  'read_tool_result',
  'search_chat_history',
  'read_chat_history',
  'search_other_chats',
  'search_notes',
  'read_note',
  'create_note',
  'edit_note',
  'get_note_highlights',
  'read_other_chat',
  'ask_expert',
  'delegate_task',
  // the copilot's own instructions, not outside data
  'load_skill',
  'run_skill_script',
])

/** Any tool that brings in outside text: the web, files, a knowledge base, an MCP server, offline libraries */
export function hasDataTools(toolNames: string[]): boolean {
  return toolNames.some((name) => !HELPER_TOOLS.has(name))
}
