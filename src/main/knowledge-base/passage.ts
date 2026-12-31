import { stat } from 'node:fs/promises'
import path from 'node:path'
import { shell } from 'electron'
import { type KbPassage, kbSupportedExtensions } from '../../shared/knowledge-base'
import { getDatabase } from './db'
import { loadCorpus } from './file-loaders'
import type { CorpusChunk } from './hybrid-search'

/** What of the document is shown around a passage, before it and after it */
const AROUND = 600

/** The passage made of these pieces of the document, as it is now, and a little of what stands around it */
export function passageOf(corpus: CorpusChunk[], fileId: number, chunks: number[]) {
  const pieces = corpus.filter((c) => c.fileId === fileId).sort((a, b) => a.chunkIndex - b.chunkIndex)
  const wanted = new Set(chunks)
  const text = pieces.filter((c) => wanted.has(c.chunkIndex)).map((c) => c.text)
  if (wanted.size === 0 || text.length < wanted.size) return { text: '', before: '', after: '' }
  const first = Math.min(...chunks)
  const last = Math.max(...chunks)
  const before = pieces.filter((c) => c.chunkIndex < first).pop()?.text ?? ''
  const after = pieces.find((c) => c.chunkIndex > last)?.text ?? ''
  return { text: text.join('\n\n'), before: lastPart(before), after: firstPart(after) }
}

/** Cut at a paragraph if there is one in the part, else between words */
function firstPart(text: string): string {
  if (text.length <= AROUND) return text
  const part = text.slice(0, AROUND)
  const end = part.lastIndexOf('\n\n')
  return end > AROUND / 3 ? part.slice(0, end) : `${part.slice(0, Math.max(1, part.lastIndexOf(' ')))}…`
}
function lastPart(text: string): string {
  if (text.length <= AROUND) return text
  const part = text.slice(-AROUND)
  const start = part.indexOf('\n\n')
  return start !== -1 && start < (AROUND * 2) / 3 ? part.slice(start + 2) : `…${part.slice(part.indexOf(' ') + 1)}`
}

async function fileOf(fileId: number): Promise<{ kbId: number; base: string; filepath: string } | null> {
  if (!Number.isInteger(fileId)) return null
  const rs = await getDatabase().execute({
    sql: `SELECT f.kb_id, f.filepath, k.name FROM kb_file f JOIN knowledge_base k ON k.id = f.kb_id WHERE f.id = ?`,
    args: [fileId],
  })
  const row = rs.rows[0]
  return row ? { kbId: Number(row.kb_id), base: String(row.name), filepath: String(row.filepath) } : null
}

const isThere = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false
  )

/** Null when the document is in no base any more */
export async function readPassage(fileId: number, chunks: number[]): Promise<KbPassage | null> {
  const file = await fileOf(fileId)
  if (!file) return null
  const { corpus } = await loadCorpus(file.kbId)
  return { base: file.base, ...passageOf(corpus, fileId, chunks), canOpen: await isThere(file.filepath) }
}

const DOCUMENTS = kbSupportedExtensions({ extended: true, images: true })

/** Only a file of a base, by its id, and only a document: nothing that runs */
export async function openKbFile(fileId: number): Promise<{ error?: string }> {
  const file = await fileOf(fileId)
  if (!file || !(await isThere(file.filepath))) return { error: 'not_found' }
  if (!DOCUMENTS.has(path.extname(file.filepath).toLowerCase())) {
    shell.showItemInFolder(file.filepath)
    return {}
  }
  const error = await shell.openPath(file.filepath)
  return error ? { error } : {}
}
