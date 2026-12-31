import type { SourceRegistry } from '@shared/sources'
import type { KnowledgeBaseSearchResult } from '@shared/types'
import { tool } from 'ai'
import { z } from 'zod'
import platform from '@/platform'

/** A knowledge base attached to a chat */
export interface SessionKnowledgeBase {
  id: number
  name: string
}

/**
 * Several knowledge bases in one chat: the tools stay the same, each gets an optional
 * `knowledge_base` argument (a name from the list in the instructions) and a search without it
 * looks in all of them. With one knowledge base nothing changes: no argument, no labels.
 */
export interface KbScope {
  kbs: SessionKnowledgeBase[]
  /** names the model uses, unique (a duplicate gets its id) */
  labels: string[]
  /** numbers the passages, so that the answer can name them */
  sources?: SourceRegistry
}

/** A passage as the model gets it, with its number first */
type Passage = {
  fileId: number
  filename: string
  section?: string
  text: string
  chunkIndex?: number
  chunkIndexes?: number[]
}
function numbered<T extends Passage>(scope: KbScope, passage: T): T & { source?: number } {
  const { fileId, filename, section, text } = passage
  const chunks = passage.chunkIndexes ?? (passage.chunkIndex === undefined ? [] : [passage.chunkIndex])
  if (!scope.sources || chunks.length === 0) return passage
  return { source: scope.sources.add({ fileId, filename, section, text, chunks }), ...passage }
}

export function makeScope(kbs: SessionKnowledgeBase[], sources?: SourceRegistry): KbScope {
  const count = new Map<string, number>()
  for (const kb of kbs) count.set(kb.name, (count.get(kb.name) ?? 0) + 1)
  return { kbs, sources, labels: kbs.map((kb) => ((count.get(kb.name) ?? 0) > 1 ? `${kb.name} (#${kb.id})` : kb.name)) }
}

const many = (scope: KbScope) => scope.kbs.length > 1

/** The knowledge base a call is about; a message for the model when it cannot be told */
export function pickKb(scope: KbScope, label?: string): SessionKnowledgeBase | string {
  if (scope.kbs.length === 1) return scope.kbs[0]
  const ix = label ? scope.labels.indexOf(label) : -1
  if (ix >= 0) return scope.kbs[ix]
  return `Say which knowledge base: knowledge_base must be one of ${scope.labels.map((l) => `"${l}"`).join(', ')}.`
}

// present in the schema only with several knowledge bases (typed as always there to keep the schema's type simple)
const kbShape = (scope: KbScope, required = true) =>
  (many(scope)
    ? {
        knowledge_base: z
          .string()
          .optional()
          .describe(
            required
              ? `Which knowledge base: ${scope.labels.map((l) => `"${l}"`).join(', ')}. Required here.`
              : `Search only this one (${scope.labels.map((l) => `"${l}"`).join(', ')}); leave out to search all`
          ),
      }
    : {}) as { knowledge_base: z.ZodOptional<z.ZodString> }

/** Results of a search in every knowledge base, each labelled; the best first, a fair share of each */
export async function searchScope(scope: KbScope, query: string, only?: string) {
  const targets = only ? scope.kbs.filter((_, i) => scope.labels[i] === only) : scope.kbs
  if (targets.length === 0)
    return `Unknown knowledge base. Choose one of ${scope.labels.map((l) => `"${l}"`).join(', ')}.`
  const controller = platform.getKnowledgeBaseController()
  const perKb = targets.length === 1 ? Infinity : Math.max(3, Math.floor(10 / targets.length))
  const lists = await Promise.all(
    targets.map(async (kb): Promise<Array<KnowledgeBaseSearchResult & { knowledge_base?: string }>> => {
      const found = await controller.search(kb.id, query)
      const label = scope.labels[scope.kbs.indexOf(kb)]
      return found.slice(0, perKb).map((r) => (many(scope) ? { ...r, knowledge_base: label } : r))
    })
  )
  return lists
    .flat()
    .sort((a, b) => b.score - a.score)
    .map((r) => numbered(scope, r))
}

export const queryKnowledgeBaseTool = (scope: KbScope) => {
  return tool({
    description:
      'Search the knowledge base by meaning and by exact words. Returns the relevant sections: source number, file, heading path and text. An empty result means the documents do not cover the query.',
    inputSchema: z.object({
      query: z.string().describe('The search query - rephrase the user question for better semantic matching'),
      ...kbShape(scope, false),
    }),
    execute: async (input: { query: string; knowledge_base?: string }) => {
      const results = await searchScope(scope, input.query, input.knowledge_base)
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

export function getFilesMetaTool(scope: KbScope) {
  return tool({
    description: `Get metadata for files in the current knowledge base. Use this to find out more about files returned from a search, like filename, size, and total number of chunks.`,
    inputSchema: z.object({
      fileIds: z.array(z.number()).describe('An array of file IDs to get metadata for.'),
      ...kbShape(scope),
    }),
    execute: async (input: { fileIds: number[]; knowledge_base?: string }) => {
      if (!input.fileIds || input.fileIds.length === 0) {
        return 'Please provide an array of file IDs.'
      }
      const kb = pickKb(scope, input.knowledge_base)
      if (typeof kb === 'string') return kb
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      return await knowledgeBaseController.getFilesMeta(kb.id, input.fileIds)
    },
  })
}

export function readFileChunksTool(scope: KbScope) {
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
      ...kbShape(scope),
    }),
    execute: async (input: { chunks: Array<{ fileId: number; chunkIndex: number }>; knowledge_base?: string }) => {
      if (!input.chunks || input.chunks.length === 0) {
        return 'Please provide an array of chunks to read.'
      }
      const kb = pickKb(scope, input.knowledge_base)
      if (typeof kb === 'string') return kb
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      const chunks = await knowledgeBaseController.readFileChunks(kb.id, input.chunks)
      return Array.isArray(chunks) ? chunks.map((c) => numbered(scope, c)) : chunks
    },
  })
}

export function getFileOutlineTool(scope: KbScope) {
  return tool({
    description: `Get the outline of a document: its sections (heading paths) in order with sizes. Use it before reading a long document section by section with read_section.`,
    inputSchema: z.object({
      fileId: z.number().describe('The ID of the file (from list_files or a search result).'),
      ...kbShape(scope),
    }),
    execute: async (input: { fileId: number; knowledge_base?: string }) => {
      const kb = pickKb(scope, input.knowledge_base)
      if (typeof kb === 'string') return kb
      const controller = platform.getKnowledgeBaseController()
      if (!controller.getFileOutline) return 'Outlines are not available on this platform.'
      const outline = await controller.getFileOutline(kb.id, input.fileId)
      return outline.length > 0
        ? outline
        : 'This file has no sections (indexed before outlines existed, or not a structured document). Use read_file_chunks.'
    },
  })
}

export function readSectionTool(scope: KbScope) {
  return tool({
    description: `Read one whole section of a document by its heading path, as shown by get_file_outline or a search result (e.g. "Install › On Linux"; "(intro)" for text before the first heading). For long documents, read the sections you need one at a time and state each one's takeaways in your answer.`,
    inputSchema: z.object({
      fileId: z.number().describe('The ID of the file.'),
      section: z.string().describe('The section heading path.'),
      ...kbShape(scope),
    }),
    execute: async (input: { fileId: number; section: string; knowledge_base?: string }) => {
      const kb = pickKb(scope, input.knowledge_base)
      if (typeof kb === 'string') return kb
      const controller = platform.getKnowledgeBaseController()
      if (!controller.readSection) return 'Reading sections is not available on this platform.'
      const read = await controller.readSection(kb.id, input.fileId, input.section)
      const section = read as (Omit<Passage, 'fileId'> & { found: boolean }) | undefined
      return section?.found ? numbered(scope, { fileId: input.fileId, ...section }) : read
    },
  })
}

export function listFilesTool(scope: KbScope) {
  return tool({
    description: `List all files in the current knowledge base. Returns file ID, filename, and chunk count for each file.`,
    inputSchema: z.object({
      page: z.number().describe('The page number to list, start from 0.'),
      pageSize: z.number().describe('The number of files to list per page.'),
      ...kbShape(scope),
    }),
    execute: async (input: { page: number; pageSize: number; knowledge_base?: string }) => {
      const kb = pickKb(scope, input.knowledge_base)
      if (typeof kb === 'string') return kb
      const knowledgeBaseController = platform.getKnowledgeBaseController()
      const files = await knowledgeBaseController.listFilesPaginated(kb.id, input.page, input.pageSize)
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

const CITING = `
### Naming the source:
Every passage has a source number. Right after a statement that rests on a passage put its number in square brackets: "The deposit is returned in 10 days [3]." Two passages: [3][5]. Use only numbers you were given (earlier ones of this conversation stay valid), only for what the passage really says, and do not add a list of sources at the end: the app shows it.
`

async function getToolSetDescription(scope: KbScope) {
  // preload the file list so the model knows what the knowledge base holds
  const knowledgeBaseController = platform.getKnowledgeBaseController()
  const perKb = scope.kbs.length === 1 ? 50 : 30
  const sections = await Promise.all(
    scope.kbs.map(async (kb, i) => {
      const files = await knowledgeBaseController.listFilesPaginated(kb.id, 0, perKb)
      const doneFiles = files.filter((f) => f.status === 'done')
      const list =
        doneFiles.length > 0
          ? doneFiles.map((f) => `- "${f.filename}" (fileId: ${f.id})`).join('\n')
          : '(No files available yet)'
      return { label: scope.labels[i], list }
    })
  )

  if (scope.kbs.length === 1) {
    return `
## Knowledge Base: "${sections[0].label}"

You have access to a knowledge base containing these documents:

${sections[0].list}

Search with query_knowledge_base (returns whole sections); for a long document use get_file_outline, then read_section.
${CITING}
### When to search:
- Search when the user's question is related to these documents and searching would help you answer accurately.
- For greetings, small talk, or questions clearly unrelated to the knowledge base, answer directly without searching.
- For follow-ups on the same topic, reuse earlier results; re-search when the topic meaningfully shifts or earlier results don't cover the new question.
`
  }

  return `
## Knowledge bases (${scope.kbs.length})

You have access to these knowledge bases and their documents:

${sections.map((x) => `### "${x.label}"\n${x.list}`).join('\n\n')}

query_knowledge_base searches all of them at once (each result names its knowledge_base) or one of them when you pass knowledge_base. Every other tool needs knowledge_base: pass the name of the knowledge base the file is in. File ids belong to one knowledge base. For a long document use get_file_outline, then read_section.
${CITING}
### When to search:
- Search when the user's question is related to these documents and searching would help you answer accurately.
- For greetings, small talk, or questions clearly unrelated to the knowledge bases, answer directly without searching.
- For follow-ups on the same topic, reuse earlier results; re-search when the topic meaningfully shifts or earlier results don't cover the new question.
`
}

export async function getToolSet(kbs: SessionKnowledgeBase[], sources?: SourceRegistry) {
  const scope = makeScope(kbs, sources)
  return {
    description: await getToolSetDescription(scope),
    tools: {
      query_knowledge_base: queryKnowledgeBaseTool(scope),
      get_files_meta: getFilesMetaTool(scope),
      read_file_chunks: readFileChunksTool(scope),
      get_file_outline: getFileOutlineTool(scope),
      read_section: readSectionTool(scope),
      list_files: listFilesTool(scope),
    },
  }
}
