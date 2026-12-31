import { mediaParts } from './tool-media'
import { TOOL_RESULT_UI_KEY } from './tool-result-ui'
import type { Message } from './types'

/**
 * Pictures the model draws in a chat (Core's draw_picture): a picture model of the user's makes them. A picture is kept
 * like any picture in a tool's result (see tool-media.ts), so it is saved, exported and deleted with the chat. The model
 * knows a picture by a short name, p1, p2…, and says it when it is asked to change one.
 */

export const DRAW_PICTURE_TOOL = 'draw_picture'
/** `from` for the last picture the user attached */
export const ATTACHED_PICTURE = 'attached'
/** Each one costs money, and a model may go on by itself */
export const PICTURES_PER_ANSWER = 4
export const PICTURE_PROMPT_MAX = 4000

export const PICTURE_SHAPES = { square: '1:1', landscape: '3:2', portrait: '2:3' } as const
export type PictureShape = keyof typeof PICTURE_SHAPES

export interface PictureRef {
  id: string
  storageKey: string
}

/** What the card shows (the model never gets it) */
export interface PictureCardUi {
  picture: { id: string; prompt: string; model: string; from?: string }
}

/** ...and that the user did not want it, which is no failure */
export type PictureResultUi = PictureCardUi | { declined: true }

export const isDrawing = (part: { type: string; toolName?: string }) =>
  part.type === 'tool-call' && part.toolName === DRAW_PICTURE_TOOL

/** The pictures drawn in these messages, oldest first */
export function drawnPictures(messages: Message[]): PictureRef[] {
  return messages.flatMap((m) =>
    (m.contentParts ?? []).flatMap((p) => {
      if (p.type !== 'tool-call' || p.toolName !== DRAW_PICTURE_TOOL) return []
      const ui = (p.result as Record<string, unknown> | undefined)?.[TOOL_RESULT_UI_KEY] as PictureCardUi | undefined
      const storageKey = mediaParts(p.result).find((r) => r.kind === 'image')?.storageKey
      return ui?.picture?.id && storageKey ? [{ id: ui.picture.id, storageKey }] : []
    })
  )
}

/** The name of the next picture: a number no earlier one has, also when some were deleted */
export function nextPictureId(pictures: PictureRef[]): string {
  return `p${Math.max(0, ...pictures.map((p) => Number(p.id.slice(1)) || 0)) + 1}`
}

/** The last picture the user attached to a message */
export function attachedPicture(messages: Message[]): string | undefined {
  for (const m of [...messages].reverse()) {
    if (m.role !== 'user') continue
    const last = (m.contentParts ?? []).findLast((p) => p.type === 'image')
    if (last?.type === 'image') return last.storageKey
  }
  return undefined
}
