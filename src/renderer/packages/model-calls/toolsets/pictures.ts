import {
  ATTACHED_PICTURE,
  DRAW_PICTURE_TOOL,
  PICTURE_PROMPT_MAX,
  PICTURE_SHAPES,
  PICTURES_PER_ANSWER,
  type PictureCardUi,
  type PictureShape,
} from '@shared/pictures'
import { mediaModelOutputSync } from '@shared/tool-media'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import { tool } from 'ai'
import { z } from 'zod'

/**
 * Drawing in a chat (Core): the picture model of the user's makes the picture and it stands in the answer. It costs
 * money each time, so the user is asked first (see packages/core/pictures-access.ts), and an answer has a limit.
 */

export const PICTURES_INSTRUCTION = `

## Pictures
When the user asks for a picture (a drawing, an illustration, a photo-like image, a logo), or to change one, make it with ${DRAW_PICTURE_TOOL}. The picture is shown in your answer by itself: do not repeat it, link to it or describe it at length. The user pays for each one and is asked first, so draw only what was asked for, and one picture unless more were asked for. A diagram, a chart or a scheme with text is not for this tool.`

export type DrawOutcome =
  | { status: 'done'; id: string; storageKey: string; mimeType: string; bytes: number; model: string }
  | { status: 'declined' }
  | { status: 'no-source' }
  | { status: 'error'; message: string }

export interface PicturesAccess {
  /** asks the user where needed, draws and keeps the picture */
  draw: (input: { prompt: string; aspectRatio?: string; from?: string }, signal?: AbortSignal) => Promise<DrawOutcome>
}

const failed = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })

export function getPicturesToolSet(access: PicturesAccess) {
  let drawn = 0
  return {
    description: PICTURES_INSTRUCTION,
    tools: {
      [DRAW_PICTURE_TOOL]: tool({
        description:
          'Draw a picture, or change one that is in the conversation. The picture model sees only what you pass here, not the conversation.',
        inputSchema: z.object({
          prompt: z
            .string()
            .describe(
              'What to draw, complete in itself: subject, setting, style, colours, mood, any text on it word for word. With `from`: what to change, and that the rest stays.'
            ),
          shape: z.enum(Object.keys(PICTURE_SHAPES) as [PictureShape, ...PictureShape[]]).optional(),
          from: z
            .string()
            .optional()
            .describe(
              `To change a picture: the name you were given for one you drew (p1, p2…), or "${ATTACHED_PICTURE}" for the last one the user attached`
            ),
        }),
        execute: async ({ prompt, shape, from }, { abortSignal }) => {
          const text = prompt.trim().slice(0, PICTURE_PROMPT_MAX)
          if (!text) return failed('The prompt is empty.')
          if (drawn >= PICTURES_PER_ANSWER)
            return failed(`At most ${PICTURES_PER_ANSWER} pictures in one answer. Ask the user whether to go on.`)
          // counted before it is made: calls may come side by side
          drawn++
          const result = await access.draw(
            { prompt: text, ...(shape ? { aspectRatio: PICTURE_SHAPES[shape] } : {}), ...(from ? { from } : {}) },
            abortSignal
          )
          if (result.status !== 'done') drawn--
          if (result.status === 'declined')
            return {
              ...failed('The user does not want this picture made. Do not try again; go on without it.'),
              [TOOL_RESULT_UI_KEY]: { declined: true },
            }
          if (result.status === 'no-source')
            return failed(`There is no picture "${from}" here. Without \`from\` a new one is drawn.`)
          if (result.status === 'error') return failed(`The picture was not made: ${result.message}`)
          const ui: PictureCardUi = {
            picture: { id: result.id, prompt: text, model: result.model, ...(from ? { from } : {}) },
          }
          return {
            content: [
              { type: 'text' as const, text: `Drawn as ${result.id}; the user sees it in your answer.` },
              { type: 'image' as const, storageKey: result.storageKey, mimeType: result.mimeType, bytes: result.bytes },
            ],
            [TOOL_RESULT_UI_KEY]: ui,
          }
        },
        // told in words: the picture itself would be paid for again with every step
        toModelOutput: ({ output }) => mediaModelOutputSync(stripToolResultUi(output), 'note'),
      }),
    },
  }
}
