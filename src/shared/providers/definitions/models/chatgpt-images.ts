import { ApiError } from '../../../models/errors'
import { CHATGPT_IMAGE_MODEL, openAIImageSize } from '../image-models'

/**
 * Pictures with a ChatGPT account instead of a key. There is no Images API behind the account: a chat model is asked
 * with the tool `image_generation`, and told to use it. The picture counts towards the limits of the plan; the free
 * plan has none (learn.chatgpt.com/docs/pricing).
 */

/** The chat models that may hold the pencil: that of the paid plans, and the one every plan has */
const HOSTS = ['gpt-6.2-sol', 'gpt-6-luna']

interface Wish {
  prompt: string
  /** data URLs to go by */
  images?: { imageUrl: string }[]
  aspectRatio?: string
}

function requestFor(model: string, { prompt, images, aspectRatio }: Wish) {
  const size = openAIImageSize(CHATGPT_IMAGE_MODEL, aspectRatio)
  return {
    model,
    instructions: 'Make the picture the user describes with the image_generation tool. Add no words.',
    input: [
      {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          ...(images ?? []).map((i) => ({ type: 'input_image', image_url: i.imageUrl, detail: 'auto' })),
        ],
      },
    ],
    // which picture model draws is left to ChatGPT: the names change, and an old one is an error
    tools: [{ type: 'image_generation', ...(size ? { size } : {}) }],
    tool_choice: { type: 'image_generation' },
    store: false,
    stream: true,
  }
}

interface Item {
  type?: string
  result?: unknown
  content?: { type?: string; text?: string; refusal?: string }[]
}
interface Event {
  type?: string
  item?: Item
  message?: string
  error?: { message?: string }
  response?: { output?: Item[]; error?: { message?: string } | null }
}

/** The picture in the stream of an answer, or what was said instead of one */
export function readPicture(stream: string): { picture?: string; said?: string } {
  let picture: string | undefined
  let said = ''
  const look = (item?: Item) => {
    if (item?.type === 'image_generation_call' && typeof item.result === 'string' && item.result) picture = item.result
    if (item?.type === 'message') {
      said =
        (item.content ?? [])
          .map((c) => c.text ?? c.refusal ?? '')
          .join('')
          .trim() || said
    }
  }
  for (const line of stream.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    let event: Event
    try {
      event = JSON.parse(line.slice(5)) as Event
    } catch {
      continue // "[DONE]"
    }
    look(event.item)
    for (const item of event.response?.output ?? []) look(item)
    const failed = event.type === 'error' ? (event.error?.message ?? event.message) : event.response?.error?.message
    if (failed) said = failed
  }
  return { picture, said: said || undefined }
}

const mimeOf = (base64: string) =>
  base64.startsWith('/9j/') ? 'image/jpeg' : base64.startsWith('UklGR') ? 'image/webp' : 'image/png'

/** What the server said, out of the body of an error */
function reasonOf(e: ApiError): string {
  try {
    const body = JSON.parse(e.responseBody ?? '') as { detail?: unknown; error?: { message?: unknown } }
    const said = body.detail ?? body.error?.message
    if (typeof said === 'string') return said
  } catch {
    // not JSON
  }
  return e.message.replace(/^API Error: /, '')
}

/** One picture as a data URL */
export async function drawWithChatGPT(
  send: typeof globalThis.fetch,
  wish: Wish,
  signal?: AbortSignal
): Promise<string> {
  let refused = ''
  for (const model of HOSTS) {
    let response: Response
    try {
      // the address is that of the API; the fetch of the sign-in turns it into the one of the account
      response = await send('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(requestFor(model, wish)),
        signal,
      })
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      refused = reasonOf(e)
      // the account does not have this model: nothing was drawn, so the next one may be asked
      if (e.statusCode === 400 && /model/i.test(refused) && /not supported/i.test(refused)) continue
      throw new ApiError(
        e.statusCode === 429 ? `The limit of your ChatGPT plan is reached for now. ${refused}` : refused,
        e.responseBody,
        e.statusCode
      )
    }
    const { picture, said } = readPicture(await response.text())
    if (picture) return `data:${mimeOf(picture)};base64,${picture}`
    throw new ApiError(`ChatGPT made no picture${said ? `: ${said}` : '.'}`)
  }
  throw new ApiError(`Your ChatGPT plan has no pictures here (the free one has none). ${refused}`)
}
