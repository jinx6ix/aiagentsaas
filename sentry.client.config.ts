// sentry.client.config.ts
import * as Sentry from '@sentry/nextjs'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.05 : 1.0,

  // Session Replay — so you can see exactly what users did before an error
  replaysSessionSampleRate: 0.05,    // 5% of all sessions
  replaysOnErrorSampleRate: 1.0,     // 100% of sessions with errors

  integrations: [
    Sentry.replayIntegration({
      // Mask sensitive inputs but keep layout visible
      maskAllText: false,
      blockAllMedia: false,
      maskAllInputs: true,          // mask all input values (passwords, etc.)
      // Block sensitive elements from replay
      block: ['.sensitive', '[data-sensitive]', '[type="password"]'],
    }),
    Sentry.browserTracingIntegration(),
  ],

  debug: false,
})
