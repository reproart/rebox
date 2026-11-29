// Rebox: telemetry removed. Kept as a no-op so existing callers keep compiling.
export async function event(_name: string, _params: any = {}) {
  return undefined
}
