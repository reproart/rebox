/** ZIM libraries (offline Wikipedia, MedlinePlus, DevDocs… from library.kiwix.org), see src/main/zim */

export interface KiwixStatus {
  state: 'not-installed' | 'downloading' | 'installed' | 'error'
  /** where kiwix-serve comes from */
  source?: 'downloaded' | 'system'
  received?: number
  total?: number
  error?: string
  /** false when there is no kiwix-serve build for this platform */
  supported: boolean
}

export interface ZimBook {
  /** id used in /content/<id>/… and search's content= (the file name without .zim) */
  id: string
  file: string
  title: string
  description: string
  language: string
  /** when the snapshot was made (YYYY-MM-DD), from the catalog or the file name; '' when unknown */
  date: string
  articleCount: number
  /** has a full-text index; without one only titles can be searched */
  fullText: boolean
}

export interface ZimStatus {
  kiwix: KiwixStatus
  books: ZimBook[]
  error?: string
}

/** download size of kiwix-serve, for the button */
export const KIWIX_DOWNLOAD_MB = 20

/** A ZIM book attached to a chat session */
export interface SessionZimBook {
  id: string
  title: string
  language?: string
  date?: string
}
