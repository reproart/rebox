import { tool } from 'ai'
import { z } from 'zod'
import platform from '@/platform'

export const queryKnowledgeBaseTool = (kbId: number) => {
  return tool({
    description: `Search the knowledge base (by meaning and by exact words). Returns the relevant sections of documents: file, section heading path, and text — a whole section when it fits, otherwise the matching part. An empty result means the documents do not cover the query.

Call this when the user's question is related to the attached documents and searching would help you answer more accurately. For greetings, chit-chat, or questions clearly unrelated to the knowledge base, answer directly. For follow-up questions on the same topic, reuse earlier results when they still apply.`,
    inputSchema: z.object({
      query: z.string().describe('The search query - rephrase the user question for better semantic matching'),
    }),
    execute: async (input: { query: string }) => {
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      const results = await knowledgeBaseController.search(kbId, input.query)
      if (Array.isArray(results) && results.length === 0) {
        return {
          results: [],
          note: "Nothing in the knowledge base is relevant to this query. Try other words (or the documents' language), or say the documents do not cover it.",
        }
      }
      return results
    },
  })
}

export function getFilesMetaTool(knowledgeBaseId: number) {
  return tool({
    description: `Get metadata for files in the current knowledge base. Use this to find out more about files returned from a search, like filename, size, and total number of chunks.`,
    inputSchema: z.object({
      fileIds: z.array(z.number()).describe('An array of file IDs to get metadata for.'),
    }),
    execute: async (input: { fileIds: number[] }) => {
      if (!input.fileIds || input.fileIds.length === 0) {
        return 'Please provide an array of file IDs.'
      }
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      return await knowledgeBaseController.getFilesMeta(knowledgeBaseId, input.fileIds)
    },
  })
}

export function readFileChunksTool(knowledgeBaseId: number) {
  return tool({
    description: `Read content chunks from specified files in the current knowledge base. Use this to get the text content of a document.`,
    inputSchema: z.object({
      chunks: z
        .array(
          z.object({
            fileId: z.number().describe('The ID of the file.'),
            chunkIndex: z.number().describe('The index of the chunk to read, start from 0.'),
          })
        )
        .describe('An array of file and chunk index pairs to read.'),
    }),
    execute: async (input: { chunks: Array<{ fileId: number; chunkIndex: number }> }) => {
      if (!input.chunks || input.chunks.length === 0) {
        return 'Please provide an array of chunks to read.'
      }
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      return await knowledgeBaseController.readFileChunks(knowledgeBaseId, input.chunks)
    },
  })
}

export function getFileOutlineTool(knowledgeBaseId: number) {
  return tool({
    description: `Get the outline of a document: its sections (heading paths) in order with sizes. Use it before reading a long document section by section with read_section.`,
    inputSchema: z.object({
      fileId: z.number().describe('The ID of the file (from list_files or a search result).'),
    }),
    execute: async (input: { fileId: number }) => {
      const controller = platform.getKnowledgeBaseController()
      if (!controller.getFileOutline) return 'Outlines are not available on this platform.'
      const outline = await controller.getFileOutline(knowledgeBaseId, input.fileId)
      return outline.length > 0
        ? outline
        : 'This file has no sections (indexed before outlines existed, or not a structured document). Use read_file_chunks.'
    },
  })
}

export function readSectionTool(knowledgeBaseId: number) {
  return tool({
    description: `Read one whole section of a document by its heading path, as shown by get_file_outline or a search result (e.g. "Install › On Linux"; "(intro)" for text before the first heading). For long documents, read the sections you need one at a time and state each one's takeaways in your answer.`,
    inputSchema: z.object({
      fileId: z.number().describe('The ID of the file.'),
      section: z.string().describe('The section heading path.'),
    }),
    execute: async (input: { fileId: number; section: string }) => {
      const controller = platform.getKnowledgeBaseController()
      if (!controller.readSection) return 'Reading sections is not available on this platform.'
      return await controller.readSection(knowledgeBaseId, input.fileId, input.section)
    },
  })
}

export function listFilesTool(knowledgeBaseId: number) {
  return tool({
    description: `List all files in the current knowledge base. Returns file ID, filename, and chunk count for each file.`,
    inputSchema: z.object({
      page: z.number().describe('The page number to list, start from 0.'),
      pageSize: z.number().describe('The number of files to list per page.'),
    }),
    execute: async (input: { page: number; pageSize: number }) => {
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      const files = await knowledgeBaseController.listFilesPaginated(knowledgeBaseId, input.page, input.pageSize)
      return files
        .filter((file) => file.status === 'done')
        .map((file) => ({
          id: file.id,
          filename: file.filename,
          chunkCount: file.chunk_count || 0,
        }))
    },
  })
}
async function getToolSetDescription(knowledgeBaseId: number, knowledgeBaseName: string) {
  // 预加载文件列表，让模型知道知识库中有什么文件
  const knowledgeBaseController = platform.getKnowledgeBaseController()
  const files = await knowledgeBaseController.listFilesPaginated(knowledgeBaseId, 0, 50)
  const doneFiles = files.filter((f) => f.status === 'done')
  const fileListStr =
    doneFiles.length > 0
      ? doneFiles.map((f) => `- "${f.filename}" (fileId: ${f.id})`).join('\n')
      : '(No files available yet)'

  return `
## Knowledge Base: "${knowledgeBaseName}"

You have access to a knowledge base containing these documents:

${fileListStr}

### Tools:
- **query_knowledge_base** - Search the documents; returns whole sections.
- **get_file_outline** / **read_section** - Outline of a document, then read it section by section.
- **read_file_chunks** - Read raw chunks by index.
- **get_files_meta** - Get file metadata.
- **list_files** - List all files (paginated).

### When to search:
- Search when the user's question is related to these documents and searching would help you answer accurately.
- For greetings, small talk, or questions clearly unrelated to the knowledge base, answer directly without searching.
- For follow-ups on the same topic, reuse earlier results; re-search when the topic meaningfully shifts or earlier results don't cover the new question.
`
}

export async function getToolSet(knowledgeBaseId: number, knowledgeBaseName: string) {
  return {
    description: await getToolSetDescription(knowledgeBaseId, knowledgeBaseName),
    tools: {
      query_knowledge_base: queryKnowledgeBaseTool(knowledgeBaseId),
      get_files_meta: getFilesMetaTool(knowledgeBaseId),
      read_file_chunks: readFileChunksTool(knowledgeBaseId),
      get_file_outline: getFileOutlineTool(knowledgeBaseId),
      read_section: readSectionTool(knowledgeBaseId),
      list_files: listFilesTool(knowledgeBaseId),
    },
  }
}
