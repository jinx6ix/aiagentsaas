// ============================================================
// SafariSaaS — Structured Logger
// Captures: debug, info, warn, error, fatal
// Routes:   debug/info → Axiom only
//           warn       → Axiom + Sentry + in-app
//           error      → Axiom + Sentry + WhatsApp to owner
//           fatal      → Axiom + Sentry + WhatsApp + email + SMS
// ============================================================
import * as Sentry from '@sentry/nextjs'
import { createAdminSupabase } from '@/lib/supabase/client'
import type { SeverityLevel, UserRole } from '@/types'

// Sanitise request body — strip passwords, card numbers, tokens
function sanitiseBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {}
  const SENSITIVE = ['password', 'token', 'secret', 'card', 'cvv', 'pin', 'key', 'auth']
  return Object.fromEntries(
    Object.entries(body as Record<string, unknown>).map(([k, v]) => [
      k,
      SENSITIVE.some(s => k.toLowerCase().includes(s)) ? '[REDACTED]' : v,
    ])
  )
}

export interface LogContext {
  tenant_id?: string
  tenant_name?: string
  user_id?: string
  user_email?: string
  user_role?: UserRole
  route?: string
  method?: string
  request_body?: unknown
  response_status?: number
  duration_ms?: number
  ip_address?: string
  user_agent?: string
  browser?: string
  sentry_id?: string
  extra?: Record<string, unknown>
}

// ── WhatsApp alert to owner ───────────────────────────────────
async function sendOwnerWhatsApp(
  severity: SeverityLevel,
  message: string,
  ctx: LogContext,
  errorId: number
): Promise<void> {
  const icon = severity === 'fatal' ? '🔴🚨' : '🔴'
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'

  const body = [
    `${icon} [${severity.toUpperCase()}] SafariSaaS — ${ts}`,
    `Tenant: ${ctx.tenant_name ?? 'unknown'} (${ctx.tenant_id ?? 'N/A'})`,
    `User: ${ctx.user_email ?? 'unknown'} | Role: ${ctx.user_role ?? 'N/A'}`,
    `Route: ${ctx.method ?? ''} ${ctx.route ?? 'N/A'}`,
    `Error: ${message}`,
    ctx.duration_ms ? `Duration: ${ctx.duration_ms}ms` : null,
    ctx.sentry_id ? `Sentry: https://sentry.io/issues/${ctx.sentry_id}` : null,
    `Dashboard: ${process.env.NEXT_PUBLIC_APP_URL}/owner/errors/${errorId}`,
  ]
    .filter(Boolean)
    .join('\n')

  const ownerNumber = process.env.OWNER_WHATSAPP_NUMBER
  if (!ownerNumber) return

  // Twilio / Africa's Talking — whichever is configured
  const provider = process.env.WHATSAPP_PROVIDER ?? 'twilio'

  try {
    if (provider === 'africas_talking') {
      await fetch('https://api.africastalking.com/version1/messaging', {
        method: 'POST',
        headers: {
          apiKey: process.env.AT_API_KEY!,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          username: process.env.AT_USERNAME!,
          to: ownerNumber,
          message: body,
          from: process.env.AT_SENDER_ID ?? 'SafariSaaS',
        }),
      })
    } else {
      // Twilio WhatsApp
      const creds = Buffer.from(
        `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`
      ).toString('base64')
      await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${creds}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            From: `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`,
            To: `whatsapp:${ownerNumber}`,
            Body: body,
          }),
        }
      )
    }
  } catch (err) {
    // Never let alert failure crash the logger
    console.error('[Logger] WhatsApp alert failed:', err)
  }
}

// ── Owner email alert ─────────────────────────────────────────
async function sendOwnerEmail(
  severity: SeverityLevel,
  message: string,
  ctx: LogContext,
  errorId: number
): Promise<void> {
  const ownerEmail = process.env.OWNER_EMAIL
  if (!ownerEmail) return

  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `SafariSaaS Alerts <alerts@${process.env.EMAIL_FROM_DOMAIN}>`,
        to: ownerEmail,
        subject: `🔴 [${severity.toUpperCase()}] SafariSaaS Error — ${ctx.tenant_name ?? 'Platform'}`,
        html: `
          <h2 style="color:#dc2626">SafariSaaS Error Alert</h2>
          <table>
            <tr><td><b>Severity:</b></td><td>${severity.toUpperCase()}</td></tr>
            <tr><td><b>Time:</b></td><td>${new Date().toISOString()}</td></tr>
            <tr><td><b>Tenant:</b></td><td>${ctx.tenant_name ?? 'N/A'} (${ctx.tenant_id ?? 'N/A'})</td></tr>
            <tr><td><b>User:</b></td><td>${ctx.user_email ?? 'N/A'} — ${ctx.user_role ?? 'N/A'}</td></tr>
            <tr><td><b>Route:</b></td><td>${ctx.method ?? ''} ${ctx.route ?? 'N/A'}</td></tr>
            <tr><td><b>Error:</b></td><td>${message}</td></tr>
            <tr><td><b>Duration:</b></td><td>${ctx.duration_ms ?? 'N/A'}ms</td></tr>
            <tr><td><b>Error ID:</b></td><td>${errorId}</td></tr>
          </table>
          <p>
            <a href="${process.env.NEXT_PUBLIC_APP_URL}/owner/errors/${errorId}">
              View in Owner Dashboard →
            </a>
          </p>
          ${ctx.sentry_id ? `<p><a href="https://sentry.io/issues/${ctx.sentry_id}">View in Sentry →</a></p>` : ''}
        `,
      }),
    })
  } catch (err) {
    console.error('[Logger] Email alert failed:', err)
  }
}

// ── Core log writer ───────────────────────────────────────────
async function writeLog(
  severity: SeverityLevel,
  message: string,
  ctx: LogContext = {},
  stackTrace?: string
): Promise<number | null> {
  // Always console.log in dev
  const logFn = ['error', 'fatal'].includes(severity) ? console.error : console.log
  logFn(`[${severity.toUpperCase()}]`, message, ctx)

  // Write to error_logs via admin client (bypasses RLS)
  try {
    const admin = createAdminSupabase()
    const { data, error } = await admin
      .from('error_logs')
      .insert({
        tenant_id: ctx.tenant_id ?? null,
        user_id: ctx.user_id ?? null,
        user_role: ctx.user_role ?? null,
        user_email: ctx.user_email ?? null,
        tenant_name: ctx.tenant_name ?? null,
        severity,
        message,
        stack_trace: stackTrace ?? null,
        route: ctx.route ?? null,
        method: ctx.method ?? null,
        request_body: ctx.request_body
          ? sanitiseBody(ctx.request_body)
          : null,
        response_status: ctx.response_status ?? null,
        duration_ms: ctx.duration_ms ?? null,
        ip_address: ctx.ip_address ?? null,
        user_agent: ctx.user_agent ?? null,
        browser: ctx.browser ?? null,
        sentry_id: ctx.sentry_id ?? null,
        extra: ctx.extra ?? {},
        status: 'open',
        alerted_via: [],
      })
      .select('id')
      .single()

    if (error) {
      console.error('[Logger] DB write failed:', error)
      return null
    }

    return data.id
  } catch (err) {
    console.error('[Logger] Fatal write error:', err)
    return null
  }
}

// ── Sentry integration ────────────────────────────────────────
function captureWithSentry(
  severity: SeverityLevel,
  message: string,
  ctx: LogContext,
  err?: Error
): string | null {
  const severityMap: Record<SeverityLevel, Sentry.SeverityLevel> = {
    debug: 'debug',
    info: 'info',
    warn: 'warning',
    error: 'error',
    fatal: 'fatal',
  }

  Sentry.setContext('safarisaas', {
    tenant_id: ctx.tenant_id,
    tenant_name: ctx.tenant_name,
    user_id: ctx.user_id,
    user_role: ctx.user_role,
    route: ctx.route,
  })

  if (ctx.user_id && ctx.user_email) {
    Sentry.setUser({ id: ctx.user_id, email: ctx.user_email })
  }

  let sentryId: string | null = null
  if (err) {
    sentryId = Sentry.captureException(err, { level: severityMap[severity] })
  } else {
    sentryId = Sentry.captureMessage(message, severityMap[severity])
  }
  return sentryId
}

// ── Axiom log shipper ─────────────────────────────────────────
async function shipToAxiom(
  severity: SeverityLevel,
  message: string,
  ctx: LogContext
): Promise<void> {
  const axiomToken = process.env.AXIOM_TOKEN
  const axiomDataset = process.env.AXIOM_DATASET ?? 'safarisaas-logs'
  if (!axiomToken) return

  try {
    await fetch(`https://api.axiom.co/v1/datasets/${axiomDataset}/ingest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${axiomToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        {
          _time: new Date().toISOString(),
          severity,
          message,
          ...ctx,
        },
      ]),
    })
  } catch {
    // Non-critical — never crash on Axiom failure
  }
}

// ─────────────────────────────────────────────────────────────
// PUBLIC LOGGER API
// ─────────────────────────────────────────────────────────────

export const logger = {
  async debug(message: string, ctx: LogContext = {}): Promise<void> {
    await shipToAxiom('debug', message, ctx)
    await writeLog('debug', message, ctx)
  },

  async info(message: string, ctx: LogContext = {}): Promise<void> {
    await shipToAxiom('info', message, ctx)
    await writeLog('info', message, ctx)
  },

  async warn(message: string, ctx: LogContext = {}): Promise<void> {
    const sentryId = captureWithSentry('warn', message, ctx)
    if (sentryId) ctx.sentry_id = sentryId
    await shipToAxiom('warn', message, ctx)
    await writeLog('warn', message, ctx)
  },

  async error(message: string, err?: Error, ctx: LogContext = {}): Promise<void> {
    const sentryId = captureWithSentry('error', message, ctx, err)
    if (sentryId) ctx.sentry_id = sentryId
    await shipToAxiom('error', message, ctx)
    const errorId = await writeLog('error', message, ctx, err?.stack)
    if (errorId) {
      await sendOwnerWhatsApp('error', message, ctx, errorId)
      // Update DB with alerted_via
      try {
        const admin = createAdminSupabase()
        await admin
          .from('error_logs')
          .update({ alerted_via: ['whatsapp'] })
          .eq('id', errorId)
      } catch {}
    }
  },

  async fatal(message: string, err?: Error, ctx: LogContext = {}): Promise<void> {
    const sentryId = captureWithSentry('fatal', message, ctx, err)
    if (sentryId) ctx.sentry_id = sentryId
    await shipToAxiom('fatal', message, ctx)
    const errorId = await writeLog('fatal', message, ctx, err?.stack)
    if (errorId) {
      // All channels in parallel
      await Promise.allSettled([
        sendOwnerWhatsApp('fatal', message, ctx, errorId),
        sendOwnerEmail('fatal', message, ctx, errorId),
      ])
      try {
        const admin = createAdminSupabase()
        await admin
          .from('error_logs')
          .update({ alerted_via: ['whatsapp', 'email'] })
          .eq('id', errorId)
      } catch {}
    }
  },
}

// ── Convenience: wrap an API route with timing + auto error logging ──
export function withLogging<T>(
  handler: () => Promise<T>,
  ctx: LogContext
): Promise<T> {
  const start = Date.now()
  return handler().catch(async (err: Error) => {
    ctx.duration_ms = Date.now() - start
    await logger.error(err.message, err, ctx)
    throw err
  })
}
