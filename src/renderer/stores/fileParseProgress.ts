import type { FileParseProgress } from '@shared/electron-types'
import { create } from 'zustand'

/**
 * Progress of files being parsed in the main process, keyed by file path: PDF pages without a
 * text layer that are being recognized with the OCR model. Shown on the attachment card.
 */
export const useFileParseProgressStore = create<{ byPath: Record<string, { done: number; total: number }> }>(() => ({
  byPath: {},
}))

export function applyFileParseProgress({ filePath, done, total }: FileParseProgress) {
  useFileParseProgressStore.setState((state) => {
    const byPath = { ...state.byPath }
    if (done >= total) delete byPath[filePath]
    else byPath[filePath] = { done, total }
    return { byPath }
  })
}

if (typeof window !== 'undefined') {
  window.electronAPI?.onFileParseProgress?.(applyFileParseProgress)
}
