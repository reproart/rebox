import * as Sentry from '@sentry/react'

// Rebox: error reporting to upstream Sentry is disabled. Sentry.init() is never called,
// so all Sentry.* calls in the app are no-ops.

export default Sentry
