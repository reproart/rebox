import { cleanSkills, type Skill } from '@shared/skills'
import { cleanStarter, type Starter } from '@shared/starter'
import type { CopilotDetail, CopilotProfile } from '@shared/types'
import { z } from 'zod'

/**
 * A copilot as one file, to give to someone or to keep: its prompt, skills, how a chat starts, its chat settings and
 * its pictures (when small). A file from someone else is not trusted: it can only ever add a copilot for the user to
 * look at and save, and what it asks for beyond what is harmless is left out (see parseCopilotFile).
 */

export const COPILOT_FILE_FORMAT = 'rebox-copilot'
export const COPILOT_FILE_VERSION = 1
export const COPILOT_FILE_MAX_BYTES = 6 * 1024 * 1024
const IMAGE_MAX_BYTES = 1024 * 1024
const PROMPT_MAX = 100_000
const NAME_MAX = 100
const DESCRIPTION_MAX = 1000

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/

export interface CopilotFileImages {
  /** as data URLs */
  avatar?: string
  background?: string
}

/** The text of the file for a copilot; pictures only when they are small data URLs */
export function buildCopilotFile(copilot: CopilotDetail, images: CopilotFileImages = {}, now = new Date()): string {
  const pic = (url: string | undefined) =>
    url && IMAGE_DATA_URL.test(url) && url.length <= IMAGE_MAX_BYTES * 1.4 ? url : undefined
  const body = {
    name: copilot.name,
    description: copilot.description || undefined,
    prompt: copilot.prompt,
    profile: copilot.profile,
    skills: copilot.skills?.length ? copilot.skills : undefined,
    starter: copilot.starter,
    tags: copilot.tags?.length ? copilot.tags : undefined,
    avatar: pic(images.avatar),
    background: pic(images.background),
  }
  return `${JSON.stringify(
    { format: COPILOT_FILE_FORMAT, version: COPILOT_FILE_VERSION, exportedAt: now.toISOString(), copilot: body },
    null,
    2
  )}\n`
}

const ProfileSchema = z.object({
  provider: z.string().optional(),
  modelId: z.string().optional(),
  thinkingLevel: z.enum(['auto', 'off', 'low', 'medium', 'high']).optional().catch(undefined),
  temperature: z.number().optional().catch(undefined),
  webBrowsing: z.boolean().optional().catch(undefined),
  knowledgeBases: z
    .array(z.object({ id: z.number().optional(), name: z.string() }))
    .optional()
    .catch(undefined),
  zimBooks: z
    .array(z.object({ id: z.string(), title: z.string().optional() }))
    .optional()
    .catch(undefined),
  chatMemory: z.enum(['off', 'chat', 'all']).optional().catch(undefined),
  mcpServers: z.array(z.string()).optional().catch(undefined),
})

const FileSchema = z.object({
  format: z.literal(COPILOT_FILE_FORMAT),
  version: z.number(),
  copilot: z.object({
    name: z.string(),
    description: z.string().optional().catch(undefined),
    prompt: z.string(),
    profile: ProfileSchema.optional().catch(undefined),
    skills: z
      .array(
        z.object({
          name: z.string(),
          description: z.string().optional(),
          content: z.string(),
          scripts: z
            .array(
              z.object({
                name: z.string(),
                description: z.string().optional(),
                args: z
                  .array(
                    z.object({
                      name: z.string(),
                      description: z.string().optional(),
                      type: z.string().optional(),
                      required: z.boolean().optional(),
                    })
                  )
                  .optional(),
                code: z.string(),
                runtime: z.string().optional().catch(undefined),
                workdir: z.string().optional().catch(undefined),
              })
            )
            .optional()
            .catch(undefined),
        })
      )
      .optional()
      .catch(undefined),
    starter: z.unknown().optional(),
    tags: z.array(z.string()).optional().catch(undefined),
    avatar: z.string().optional().catch(undefined),
    background: z.string().optional().catch(undefined),
  }),
})

/** What the file asked for that was not taken over, for the user to be told */
export type Dropped =
  | { kind: 'model'; name: string }
  | { kind: 'webBrowsing' }
  | { kind: 'chatMemory' }
  | { kind: 'knowledgeBases'; names: string[] }
  | { kind: 'zimBooks'; names: string[] }
  | { kind: 'image'; which: 'avatar' | 'background' }

export type ParsedCopilot =
  | {
      ok: true
      copilot: CopilotDetail
      dropped: Dropped[]
      /** how many scripts the skills carry, and how many of them are system scripts (run on the computer): the user is told */
      scripts: number
      systemScripts: number
    }
  | { ok: false; error: 'too-large' | 'not-json' | 'not-a-copilot' | 'newer-version' | 'empty' }

/**
 * A copilot from the text of a file. It is made new (its own id and date), and only what cannot give a stranger's
 * prompt more reach than the user has already given is kept:
 *  - web search only when the file turns it off; memory of other chats never "all of them"; no knowledge bases or
 *    libraries (a prompt could read them out and send them on): the user can pick those in the editor;
 *  - a model only if `hasModel` says it is there;
 *  - the tool servers it lists (this only narrows), thinking level and temperature;
 *  - pictures only as small data URLs (nothing is fetched from an address).
 * The prompt and the skills are text for the user to read in the editor before saving.
 */
export function parseCopilotFile(
  text: string,
  options: { newId: () => string; now?: number; hasModel?: (provider: string, modelId: string) => boolean }
): ParsedCopilot {
  if (text.length > COPILOT_FILE_MAX_BYTES) return { ok: false, error: 'too-large' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'not-json' }
  }
  const parsed = FileSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'not-a-copilot' }
  if (parsed.data.version > COPILOT_FILE_VERSION) return { ok: false, error: 'newer-version' }

  const f = parsed.data.copilot
  const name = f.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
  const prompt = f.prompt.trim().slice(0, PROMPT_MAX)
  if (!name || !prompt) return { ok: false, error: 'empty' }

  const dropped: Dropped[] = []
  const p = f.profile
  const profile: CopilotProfile = {}
  if (p) {
    if (p.provider && p.modelId) {
      if (options.hasModel?.(p.provider, p.modelId) ?? true) {
        profile.provider = p.provider
        profile.modelId = p.modelId
      } else dropped.push({ kind: 'model', name: `${p.provider} / ${p.modelId}` })
    }
    if (p.thinkingLevel !== undefined) profile.thinkingLevel = p.thinkingLevel
    if (typeof p.temperature === 'number' && Number.isFinite(p.temperature)) {
      profile.temperature = Math.min(2, Math.max(0, p.temperature))
    }
    if (p.webBrowsing === false) profile.webBrowsing = false
    else if (p.webBrowsing === true) dropped.push({ kind: 'webBrowsing' })
    if (p.chatMemory === 'off' || p.chatMemory === 'chat') profile.chatMemory = p.chatMemory
    else if (p.chatMemory === 'all') dropped.push({ kind: 'chatMemory' })
    if (p.mcpServers) profile.mcpServers = p.mcpServers.filter((s) => typeof s === 'string').slice(0, 50)
    if (p.knowledgeBases?.length) dropped.push({ kind: 'knowledgeBases', names: p.knowledgeBases.map((k) => k.name) })
    if (p.zimBooks?.length) dropped.push({ kind: 'zimBooks', names: p.zimBooks.map((b) => b.title || b.id) })
  }

  const image = (value: string | undefined, which: 'avatar' | 'background') => {
    if (!value) return undefined
    if (IMAGE_DATA_URL.test(value) && value.length <= IMAGE_MAX_BYTES * 1.4) return value
    dropped.push({ kind: 'image', which })
    return undefined
  }
  const avatar = image(f.avatar, 'avatar')
  const background = image(f.background, 'background')

  const skills: Skill[] = cleanSkills(
    f.skills?.map((s) => ({
      ...s,
      description: s.description ?? '',
      scripts: s.scripts?.map((sc) => ({
        ...sc,
        runtime: sc.runtime as 'node' | undefined,
        workdir: sc.workdir as 'temp' | undefined,
        description: sc.description ?? '',
        args: sc.args?.map((a) => ({
          name: a.name,
          description: a.description ?? '',
          type: (a.type as 'string') ?? 'string',
          required: a.required,
        })),
      })),
    }))
  )
  const starter = cleanStarter(f.starter as Starter | undefined)
  const now = options.now ?? Date.now()
  const copilot: CopilotDetail = {
    id: options.newId(),
    name,
    prompt,
    ...(f.description?.trim() ? { description: f.description.trim().slice(0, DESCRIPTION_MAX) } : {}),
    ...(Object.keys(profile).length > 0 ? { profile } : {}),
    ...(skills.length > 0 ? { skills } : {}),
    ...(starter ? { starter } : {}),
    ...(f.tags?.length ? { tags: f.tags.slice(0, 10).map((t) => String(t).slice(0, 40)) } : {}),
    ...(avatar ? { avatar: { type: 'url' as const, url: avatar } } : {}),
    ...(background ? { backgroundImage: { type: 'url' as const, url: background } } : {}),
    createdAt: now,
    updatedAt: now,
  }
  const allScripts = skills.flatMap((sk) => sk.scripts ?? [])
  return {
    ok: true,
    copilot,
    dropped,
    scripts: allScripts.length,
    systemScripts: allScripts.filter((sc) => sc.runtime !== undefined).length,
  }
}

/** A name for the copy that is not yet taken: "Name", then "Name (2)", "Name (3)" */
export function uniqueCopilotName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()))
  if (!used.has(name.trim().toLowerCase())) return name
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

/** A file name for the export: the copilot's name without what a file name may not hold */
export function copilotFileName(name: string): string {
  const base =
    name
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are not allowed in a file name
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)
      .replace(/[. ]+$/, '') || 'copilot'
  return `${base}.copilot.json`
}
