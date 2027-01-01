/**
 * Tools Rebox adds itself that bring in no outside data: arithmetic, the conversation's own history, the expert's
 * and the agent's reports, Core's artifacts, manual, tasks and reactions. A chat with only these has nothing to weigh
 * sources about. (`mqtt_read` is not here: what it reads was written by someone else.)
 */
const HELPER_TOOLS = new Set([
  'calculate',
  'read_tool_result',
  // what the tools on request take (see shared/tools-on-demand.ts)
  'tool_help',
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
  // Core
  'artifact_create',
  'artifact_edit',
  'artifact_read',
  'app_help',
  'task_list',
  'task_create',
  'task_update',
  'draw_picture',
  'reaction_list',
  'reaction_test',
  'reaction_create',
  'reaction_update',
  'mqtt_publish',
  // it searches nothing: it asks the user to switch the search on
  'need_web_search',
])

/**
 * Of these, the ones of Core whose result can be long all the same: sections of the manual, a whole artifact. In later
 * turns such a result is a note that names read_tool_result, so that tool goes with them from the start: one that came
 * later would change the list of tools, which stands in front of the prompt cache.
 */
const LONG_RESULT_HELPERS = new Set(['app_help', 'artifact_read'])

/** Any tool that brings in outside text: the web, files, a knowledge base, an MCP server, offline libraries */
export function hasDataTools(toolNames: string[]): boolean {
  return toolNames.some((name) => !HELPER_TOOLS.has(name))
}

/** Any tool whose result can be too long to stay in the history, so that the chat needs read_tool_result */
export function hasLongResultTools(toolNames: string[]): boolean {
  return hasDataTools(toolNames) || toolNames.some((name) => LONG_RESULT_HELPERS.has(name))
}
