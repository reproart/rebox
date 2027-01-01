import NiceModal from '@ebay/nice-modal-react'
import { ATTACHED_PICTURE, attachedPicture, drawnPictures, nextPictureId } from '@shared/pictures'
import { ApiError } from '@shared/models/errors'
import { getModel } from '@shared/providers'
import type { Message } from '@shared/types'
import { createModelDependencies } from '@/adapters'
import { setUpProviders } from '@/hooks/useProviders'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'
import { chatPictureModel, imageModelGroups } from '../image-models'
import { recordPictures } from '../spending'
import type { PicturesAccess } from '../model-calls/toolsets/pictures'

export const DRAW_PICTURE_MODAL_ID = 'draw-picture'

export interface DrawPictureAsk {
  prompt: string
  /** the picture that is changed */
  sourceKey?: string
}
export type DrawPictureAnswer = { draw: boolean; always?: boolean }

/** The chats whose pictures are drawn without a question, until Rebox is started anew */
const freely = new Set<string>()

const currentModel = () => {
  const settings = settingsStore.getState()
  return chatPictureModel(imageModelGroups(setUpProviders(settings)), settings.chatPictureModel)
}

// one question, and one picture, at a time
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}

async function ask(sessionId: string, question: DrawPictureAsk, signal?: AbortSignal): Promise<boolean> {
  if (freely.has(sessionId)) return true
  let onAbort: (() => void) | undefined
  const stopped = new Promise<undefined>((resolve) => {
    onAbort = () => {
      void NiceModal.hide(DRAW_PICTURE_MODAL_ID)
      resolve(undefined)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const shown = NiceModal.show(DRAW_PICTURE_MODAL_ID, { ...question }) as Promise<DrawPictureAnswer | undefined>
    const answer = await Promise.race([shown, stopped])
    if (answer?.draw && answer.always) freely.add(sessionId)
    return answer?.draw === true
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

/** Most providers send the picture itself; an address of it lasts for minutes, so it is fetched at once */
async function asDataUrl(picture: string, signal?: AbortSignal): Promise<string> {
  if (picture.startsWith('data:')) return picture
  if (!/^https?:/.test(picture)) return `data:image/png;base64,${picture}`
  const response = await fetch(picture, { signal })
  if (!response.ok) throw new Error(`the picture could not be fetched (${response.status})`)
  const blob = await response.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Why it failed, in the provider's own words where it gave them ("rejected by the safety system" is one to know) */
export function failureText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  const body = err instanceof ApiError ? err.responseBody : undefined
  let said: unknown = body
  try {
    const json = JSON.parse(body ?? '') as { error?: { message?: unknown } | string; message?: unknown }
    said = (typeof json.error === 'object' ? json.error?.message : json.error) ?? json.message ?? body
  } catch {
    /* not JSON: as it is */
  }
  return (typeof said === 'string' && said && !text.includes(said) ? `${text}: ${said}` : text).slice(0, 500)
}

/** Drawing for one answer; undefined when it is off or there is no picture model */
export function picturesAccessFor(sessionId: string, before: Message[]): PicturesAccess | undefined {
  if (settingsStore.getState().picturesInChat === false || !currentModel()) return undefined
  const pictures = drawnPictures(before)
  const attached = attachedPicture(before)
  return {
    draw: (input, signal) =>
      inTurn(async () => {
        const from = input.from?.trim().toLowerCase()
        const sourceKey = from === ATTACHED_PICTURE ? attached : pictures.find((p) => p.id === from)?.storageKey
        if (from && !sourceKey) return { status: 'no-source' }
        if (signal?.aborted) return { status: 'declined' }
        if (!(await ask(sessionId, { prompt: input.prompt, ...(sourceKey ? { sourceKey } : {}) }, signal)))
          return { status: 'declined' }
        // the model may have been changed in the question
        const chosen = currentModel()
        if (!chosen) return { status: 'error', message: 'no picture model is set up' }
        try {
          const dependencies = await createModelDependencies()
          const model = getModel(
            { provider: chosen.provider, modelId: chosen.model },
            settingsStore.getState().getSettings(),
            await platform.getConfig(),
            dependencies
          )
          const source = sourceKey ? await dependencies.storage.getImage(sourceKey) : ''
          if (sourceKey && !source) return { status: 'no-source' }
          const [made] = await model.paint(
            {
              prompt: input.prompt,
              num: 1,
              ...(source ? { images: [{ imageUrl: source }] } : {}),
              ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
            },
            signal
          )
          if (made) recordPictures({ provider: chosen.provider, modelId: chosen.model }, 1, sessionId)
          if (!made) return { status: 'error', message: `${chosen.name} answered without a picture` }
          const dataUrl = await asDataUrl(made, signal)
          const storageKey = await dependencies.storage.saveImage(`chat:${sessionId}`, dataUrl)
          const id = nextPictureId(pictures)
          pictures.push({ id, storageKey })
          return {
            status: 'done',
            id,
            storageKey,
            mimeType: /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/png',
            bytes: Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4),
            model: chosen.name,
          }
        } catch (err) {
          if (signal?.aborted) return { status: 'declined' }
          return { status: 'error', message: failureText(err) }
        }
      }),
  }
}
