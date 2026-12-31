import { z } from 'zod'

/**
 * Artifacts (Core server): documents the model makes for the user (a page, a diagram, a longer text) that are kept
 * with the chat and shown in a panel next to it, instead of being pasted into the message. A change is a new
 * version, and the model changes one by small replacements, so the history holds a diff, not the whole page again.
 */

export const CORE_SERVER_ID = 'core'

export const ARTIFACT_KINDS = ['html', 'svg', 'markdown', 'mermaid'] as const
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]

export const ARTIFACTS_MAX = 30
export const ARTIFACT_VERSIONS_MAX = 20
export const ARTIFACT_CONTENT_MAX = 1_000_000
export const ARTIFACT_TITLE_MAX = 100

export const ArtifactVersionSchema = z.object({
  /** 1, 2, 3…; stays when old versions are dropped */
  n: z.number().int().min(1),
  content: z.string(),
  createdAt: z.number(),
  /** what the change was, when the model said */
  note: z.string().optional(),
})
export type ArtifactVersion = z.infer<typeof ArtifactVersionSchema>

export const ArtifactSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(ARTIFACT_KINDS),
  /** oldest first; the last one is current */
  versions: z.array(ArtifactVersionSchema).min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type Artifact = z.infer<typeof ArtifactSchema>

export function currentVersion(artifact: Artifact): ArtifactVersion {
  return artifact.versions[artifact.versions.length - 1]
}

export function cleanTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim().slice(0, ARTIFACT_TITLE_MAX) || 'Untitled'
}

export type ArtifactResult<T> = { ok: true; value: T } | { ok: false; message: string }

export function makeArtifact(
  input: { title: string; kind: ArtifactKind; content: string },
  now: number,
  id: string
): ArtifactResult<Artifact> {
  if (!ARTIFACT_KINDS.includes(input.kind)) {
    return { ok: false, message: `Unknown kind. Use one of: ${ARTIFACT_KINDS.join(', ')}.` }
  }
  if (!input.content.trim()) return { ok: false, message: 'The content is empty.' }
  if (input.content.length > ARTIFACT_CONTENT_MAX) {
    return { ok: false, message: `Too long: at most ${ARTIFACT_CONTENT_MAX} characters.` }
  }
  return {
    ok: true,
    value: {
      id,
      title: cleanTitle(input.title),
      kind: input.kind,
      versions: [{ n: 1, content: input.content, createdAt: now }],
      createdAt: now,
      updatedAt: now,
    },
  }
}

/** The artifact with `content` as its new current version (the oldest versions go past the limit) */
export function withNewVersion(artifact: Artifact, content: string, now: number, note?: string): Artifact {
  const n = currentVersion(artifact).n + 1
  const versions = [...artifact.versions, { n, content, createdAt: now, ...(note ? { note: note.slice(0, 200) } : {}) }]
  return { ...artifact, versions: versions.slice(-ARTIFACT_VERSIONS_MAX), updatedAt: now }
}

export interface ArtifactEdit {
  old_text: string
  new_text: string
}

/**
 * Replacements applied in order, each on the result of the one before. Each `old_text` must occur exactly once, so
 * a replacement never lands in the wrong place; nothing is changed when one cannot be applied.
 */
export function applyArtifactEdits(content: string, edits: ArtifactEdit[]): ArtifactResult<string> {
  if (!edits.length) return { ok: false, message: 'No edits given.' }
  let text = content
  for (const [i, edit] of edits.entries()) {
    const at = `Edit ${i + 1}: `
    if (!edit.old_text) return { ok: false, message: `${at}old_text is empty.` }
    const first = text.indexOf(edit.old_text)
    if (first === -1) {
      return {
        ok: false,
        message: `${at}old_text was not found. Copy it exactly from the current text (artifact_read), spaces and line breaks included.`,
      }
    }
    if (text.indexOf(edit.old_text, first + 1) !== -1) {
      return {
        ok: false,
        message: `${at}old_text occurs more than once. Add the lines around it so that it is unique.`,
      }
    }
    text = text.slice(0, first) + edit.new_text + text.slice(first + edit.old_text.length)
  }
  if (!text.trim()) return { ok: false, message: 'The edits would leave the artifact empty.' }
  if (text.length > ARTIFACT_CONTENT_MAX) {
    return { ok: false, message: `The result would be too long: at most ${ARTIFACT_CONTENT_MAX} characters.` }
  }
  return { ok: true, value: text }
}

/** What a list shows: no content */
export function artifactSummary(artifact: Artifact) {
  const current = currentVersion(artifact)
  return {
    id: artifact.id,
    title: artifact.title,
    kind: artifact.kind,
    version: current.n,
    chars: current.content.length,
    updatedAt: artifact.updatedAt,
  }
}

/** File name and type for saving an artifact */
export function artifactFile(artifact: Artifact): { name: string; mime: string } {
  const base =
    artifact.title
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'artifact'
  const ext = { html: 'html', svg: 'svg', markdown: 'md', mermaid: 'mmd' }[artifact.kind]
  const mime = { html: 'text/html', svg: 'image/svg+xml', markdown: 'text/markdown', mermaid: 'text/plain' }[
    artifact.kind
  ]
  return { name: `${base}.${ext}`, mime }
}
