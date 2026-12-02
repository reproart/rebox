import fs from 'node:fs/promises'
import path from 'node:path'
import { nativeImage } from 'electron'

/** Longest side sent to the vision model; bigger images are scaled down */
const MAX_SIDE = 2048
/** An image Electron can't decode is sent as it is, up to this size */
const MAX_RAW_BYTES = 8 * 1024 * 1024

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
}

/** An image file as a data URL a vision model accepts: PNG and JPEG scaled to MAX_SIDE, as JPEG */
export async function imageForVision(file: string): Promise<{ dataUrl: string; mediaType: string }> {
  const image = nativeImage.createFromPath(file)
  if (!image.isEmpty()) {
    const { width, height } = image.getSize()
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const fitted = scale < 1 ? image.resize({ width: Math.round(width * scale), quality: 'best' }) : image
    return { dataUrl: `data:image/jpeg;base64,${fitted.toJPEG(85).toString('base64')}`, mediaType: 'image/jpeg' }
  }
  const { size } = await fs.stat(file)
  if (size > MAX_RAW_BYTES) throw new Error(`${path.basename(file)} is too large to send to the OCR model`)
  const mediaType = MEDIA_TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream'
  return { dataUrl: `data:${mediaType};base64,${(await fs.readFile(file)).toString('base64')}`, mediaType }
}
