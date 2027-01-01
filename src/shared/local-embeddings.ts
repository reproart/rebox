/** Built-in offline embedding model (model2vec, runs in the main process). */
export const LOCAL_EMBEDDING_PROVIDER_ID = 'rebox-local'
export const LOCAL_EMBEDDING_MODEL_ID = 'potion-multilingual-128M'
export const LOCAL_EMBEDDING_MODEL_STRING = `${LOCAL_EMBEDDING_PROVIDER_ID}:${LOCAL_EMBEDDING_MODEL_ID}`
export const LOCAL_EMBEDDING_DOWNLOAD_MB = 530

export type LocalEmbeddingsState = 'not-installed' | 'downloading' | 'converting' | 'installed' | 'error'

export interface LocalEmbeddingsStatus {
  state: LocalEmbeddingsState
  dir: string
  /** Folder chosen by the user (instead of the app's own download folder) */
  customDir: boolean
  received?: number
  total?: number
  error?: string
}

/**
 * Version of the vectors the built-in model produces. Raise it whenever the same text starts giving another
 * vector (tokenizer, truncation, model files): on the next start every index made by the model is rebuilt,
 * because old vectors compared with new ones give wrong matches without any error.
 * 1 = before the exact tokenizer; 2 = reference tokenizer + 512-token limit.
 */
export const LOCAL_EMBEDDING_SPACE = 2

/**
 * How long to wait between two batches of an indexing. A provider should not be overwhelmed; the built-in model only
 * has to let the window have its turn.
 */
export const batchPauseMs = (model: unknown) =>
  (model as { provider?: unknown } | null)?.provider === LOCAL_EMBEDDING_PROVIDER_ID ? 5 : 100
