/**
 * Rebox has no error reporting: Chatbox sent errors to its Sentry. Its calls stay in the code as
 * no-ops, so error paths read the same; errors are still logged locally where they happen.
 */

type Scope = {
  setTag(key: string, value: unknown): void
  setExtra(key: string, value: unknown): void
  setContext(key: string, value: unknown): void
  setLevel(level: string): void
  setFingerprint(fingerprint: string[]): void
  setUser(user: unknown): void
}

const scope: Scope = {
  setTag() {},
  setExtra() {},
  setContext() {},
  setLevel() {},
  setFingerprint() {},
  setUser() {},
}

export function captureException(_error: unknown, _context?: unknown): void {}
export function captureMessage(_message: string, _context?: unknown): void {}
export function withScope(callback: (scope: Scope) => void): void {
  callback(scope)
}
export function getCurrentScope(): Scope {
  return scope
}
