import { t } from 'i18next'

export function getToolName(toolName: string): string {
  // Use translation keys that i18next cli can detect
  const toolNames: Record<string, string> = {
    query_knowledge_base: t('Query Knowledge Base'),
    get_files_meta: t('Get Files Meta'),
    read_file_chunks: t('Read File Chunks'),
    list_files: t('List Files'),
    web_search: t('Web Search'),
    need_web_search: t('Web search is needed'),
    file_search: t('File Search'),
    code_search: t('Code Search'),
    terminal: t('Terminal'),
    create_file: t('Create File'),
    edit_file: t('Edit File'),
    delete_file: t('Delete File'),
    read_file: t('Read File'),
    parse_link: t('Parse Link'),
    search_chat_history: t('Search chat history'),
    read_chat_history: t('Read chat history'),
    delegate_task: t('Agent'),
    ask_expert: t('Expert'),
    calculate: t('Calculate'),
    read_tool_result: t('Read tool result'),
    tool_help: t('Read what tools take'),
    doc_map_read: t('Read document map'),
    doc_map_list: t('List document maps'),
    doc_map_write: t('Write document map'),
    book_contents: t('Book contents'),
    search_book: t('Search book'),
    read_book: t('Read book'),
    book_highlights: t('Book highlights'),
    get_note_highlights: t('Note highlights'),
  }

  return toolNames[toolName] || toolName
}
