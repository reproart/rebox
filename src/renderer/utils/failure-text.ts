import { ApiError } from '@shared/models/errors'

/** Why it failed, in the provider's own words where it gave them ("rejected by the safety system" is one to know) */
export function failureText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  const body = err instanceof ApiError ? err.responseBody : undefined
  let said: unknown = body
  try {
    const json = JSON.parse(body ?? '') as {
      error?: { message?: unknown } | string
      message?: unknown
      detail?: unknown
    }
    said = (typeof json.error === 'object' ? json.error?.message : json.error) ?? json.message ?? json.detail ?? body
  } catch {
    /* not JSON: as it is */
  }
  return (typeof said === 'string' && said && !text.includes(said) ? `${text}: ${said}` : text).slice(0, 500)
}
