import * as Sentry from '../../shared/utils/sentry'
import type { SentryAdapter, SentryScope } from '../../shared/utils/sentry_adapter'

function initSentry() {
  // Rebox: error reporting to upstream Sentry is disabled; Sentry.init() is never called,
  // so the adapter below is effectively a no-op.
}

initSentry()

/**
 * 主进程的 Sentry 适配器实现
 * 使用 @sentry/node 进行错误上报
 */
export class MainSentryAdapter implements SentryAdapter {
  captureException(error: unknown): void {
    Sentry.captureException(error)
  }

  withScope(callback: (scope: SentryScope) => void): void {
    Sentry.withScope((sentryScope) => {
      const scope: SentryScope = {
        setTag(key: string, value: string): void {
          sentryScope.setTag(key, value)
        },
        setExtra(key: string, value: unknown): void {
          sentryScope.setExtra(key, value)
        },
      }
      callback(scope)
    })
  }
}

export const sentry = new MainSentryAdapter()
