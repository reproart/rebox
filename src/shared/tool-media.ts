/**
 * Pictures, sounds and other binary parts in the result of an MCP tool. A result is `{content: [...]}`; its parts are
 * text, `image` / `audio` (base64 `data` and a `mimeType`) or a `resource` that may carry a base64 `blob`.
 *
 * A model that is sent such a part as text pays for every character of the base64 (a picture of 100 KB is 75 to 130
 * thousand tokens), and in a long reply every step sends the earlier results again. So:
 * - a result goes to the model with its media as a short note, or, where the provider takes pictures in a tool result
 *   and the model sees pictures, as a real picture (a thousand or two tokens);
 * - a saved result holds a `storageKey` of the blob instead of the base64 (the chat stays small), and the tool's card
 *   shows the picture from there.
 */

export type MediaKind = 'image' | 'audio' | 'blob'

/** A media part as it is held in a saved result: the bytes are in the blob storage */
export interface StoredMediaPart {
  type: 'image' | 'audio' | 'resource'
  storageKey: string
  mimeType: string
  /** size of the bytes */
  bytes: number
  name?: string
}

interface RawPart {
  type?: string
  text?: string
  data?: string
  mimeType?: string
  storageKey?: string
  bytes?: number
  resource?: { uri?: string; mimeType?: string; text?: string; blob?: string }
}

export interface MediaRef {
  /** position in `content` */
  index: number
  kind: MediaKind
  mimeType: string
  /** base64, when the part still carries it */
  data?: string
  storageKey?: string
  bytes: number
  name?: string
}

const base64Bytes = (b64: string) =>
  Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)

function contentOf(result: unknown): RawPart[] | null {
  const content = (result as { content?: unknown } | null)?.content
  return Array.isArray(content) ? (content as RawPart[]) : null
}

/** The media parts of a result, in order (each with its place in `content`) */
export function mediaParts(result: unknown): MediaRef[] {
  const content = contentOf(result)
  if (!content) return []
  const out: MediaRef[] = []
  content.forEach((p, index) => {
    if (!p || typeof p !== 'object') return
    if (
      (p.type === 'image' || p.type === 'audio') &&
      (typeof p.data === 'string' || typeof p.storageKey === 'string')
    ) {
      out.push({
        index,
        kind: p.type,
        mimeType: p.mimeType || (p.type === 'image' ? 'image/png' : 'audio/wav'),
        ...(typeof p.data === 'string' ? { data: p.data } : {}),
        ...(typeof p.storageKey === 'string' ? { storageKey: p.storageKey } : {}),
        bytes: typeof p.bytes === 'number' ? p.bytes : typeof p.data === 'string' ? base64Bytes(p.data) : 0,
      })
    } else if (
      p.type === 'resource' &&
      p.resource &&
      (typeof p.resource.blob === 'string' || typeof p.storageKey === 'string')
    ) {
      out.push({
        index,
        kind: 'blob',
        mimeType: p.resource.mimeType || p.mimeType || 'application/octet-stream',
        ...(typeof p.resource.blob === 'string' ? { data: p.resource.blob } : {}),
        ...(typeof p.storageKey === 'string' ? { storageKey: p.storageKey } : {}),
        bytes:
          typeof p.bytes === 'number'
            ? p.bytes
            : typeof p.resource.blob === 'string'
              ? base64Bytes(p.resource.blob)
              : 0,
        ...(p.resource.uri ? { name: p.resource.uri } : {}),
      })
    }
  })
  return out
}

export const hasMedia = (result: unknown) => mediaParts(result).length > 0

const size = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** What stands for a media part in the text a model reads */
export function mediaNote(m: Pick<MediaRef, 'kind' | 'mimeType' | 'bytes' | 'name'>): string {
  const what = m.kind === 'image' ? 'image' : m.kind === 'audio' ? 'audio' : 'file'
  const name = m.name ? ` ${m.name}` : ''
  return `[${what}${name}: ${m.mimeType}, ${size(m.bytes)} — shown to the user in the tool card; its content is not sent to you as text]`
}

/** The result with each media part replaced by a text part holding its note (everything else is as it was) */
export function resultWithNotes<T>(result: T): T {
  const refs = mediaParts(result)
  const content = contentOf(result)
  if (refs.length === 0 || !content) return result
  const byIndex = new Map(refs.map((r) => [r.index, r]))
  return {
    ...(result as object),
    content: content.map((p, i) => {
      const ref = byIndex.get(i)
      return ref ? { type: 'text', text: mediaNote(ref) } : p
    }),
  } as T
}

/** The text of a result as a model that takes no media reads it: its text parts and the notes, one to a line */
export function resultText(result: unknown): string {
  const content = contentOf(resultWithNotes(result)) ?? []
  return content
    .map((p) =>
      p?.type === 'text' ? String(p.text ?? '') : p && typeof p === 'object' ? JSON.stringify(p) : String(p)
    )
    .join('\n')
}

/**
 * The result with the base64 of every media part moved to the blob storage (`save` returns the key): what is kept in a
 * chat. A part that was stored already is left alone; a failed save leaves that part as a note-only part.
 */
export async function stashMedia<T>(
  result: T,
  save: (mimeType: string, base64: string) => Promise<string>
): Promise<T> {
  const refs = mediaParts(result).filter((r) => r.data !== undefined)
  const content = contentOf(result)
  if (refs.length === 0 || !content) return result
  const replaced = new Map<number, RawPart>()
  for (const ref of refs) {
    try {
      const storageKey = await save(ref.mimeType, ref.data as string)
      replaced.set(ref.index, {
        type: ref.kind === 'blob' ? 'resource' : ref.kind,
        storageKey,
        mimeType: ref.mimeType,
        bytes: ref.bytes,
        ...(ref.kind === 'blob' ? { resource: { uri: ref.name, mimeType: ref.mimeType } } : {}),
      })
    } catch {
      replaced.set(ref.index, { type: 'text', text: mediaNote(ref) })
    }
  }
  return { ...(result as object), content: content.map((p, i) => replaced.get(i) ?? p) } as T
}

/** What a tool result becomes for the model */
export type MediaModelOutput =
  | { type: 'text' | 'error-text'; value: string }
  | {
      type: 'content'
      value: ({ type: 'text'; text: string } | { type: 'image-data'; data: string; mediaType: string })[]
    }

type OutputPart = { type: 'text'; text: string } | { type: 'image-data'; data: string; mediaType: string }

function buildOutput(result: unknown, mode: 'media' | 'note', dataOf: Map<number, string>): MediaModelOutput {
  const isError = (result as { isError?: boolean } | null)?.isError === true
  if (mode === 'note') return { type: isError ? 'error-text' : 'text', value: resultText(result) }
  const refs = new Map(mediaParts(result).map((r) => [r.index, r]))
  const value: OutputPart[] = []
  for (const [i, p] of (contentOf(result) ?? []).entries()) {
    const ref = refs.get(i)
    if (!ref) {
      value.push({ type: 'text', text: p?.type === 'text' ? String(p.text ?? '') : JSON.stringify(p) })
    } else if (ref.kind === 'image' && dataOf.has(i)) {
      value.push({ type: 'image-data', data: dataOf.get(i) as string, mediaType: ref.mimeType })
    } else {
      value.push({ type: 'text', text: mediaNote(ref) })
    }
  }
  return { type: 'content', value }
}

/**
 * A result with media as the model's output: notes only (`mode` 'note'), or text parts with the pictures as real
 * pictures (`mode` 'media', pictures only: a sound or a file stays a note). Here the pictures are the ones the result
 * still carries; a picture that was moved to the storage is a note (see mediaModelOutput).
 */
export function mediaModelOutputSync(result: unknown, mode: 'media' | 'note'): MediaModelOutput {
  const dataOf = new Map<number, string>()
  for (const r of mediaParts(result)) if (r.kind === 'image' && r.data) dataOf.set(r.index, r.data)
  return buildOutput(result, mode, dataOf)
}

/** The same, reading the pictures of a saved result from the storage (`getData` gives a stored part's base64, or null) */
export async function mediaModelOutput(
  result: unknown,
  mode: 'media' | 'note',
  getData?: (storageKey: string) => Promise<string | null>
): Promise<MediaModelOutput> {
  const dataOf = new Map<number, string>()
  if (mode === 'media') {
    for (const r of mediaParts(result)) {
      if (r.kind !== 'image') continue
      const data = r.data ?? (r.storageKey && getData ? await getData(r.storageKey) : null)
      if (data) dataOf.set(r.index, data)
    }
  }
  return buildOutput(result, mode, dataOf)
}
