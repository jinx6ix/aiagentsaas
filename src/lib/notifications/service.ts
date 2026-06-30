// ============================================================
// SafariSaaS — Notification Service
// Channels: WhatsApp (Twilio/AT) + Email (Resend) + In-app (Supabase)
// Used for: task assignments, handovers, permission requests,
//           verification approvals, system alerts
// ============================================================
import { createAdminSupabase } from '@/lib/supabase/client'
import { logger } from '@/lib/logging/logger'
import type { NotificationChannel, User, Task } from '@/types'

// ── WhatsApp template IDs (pre-approved with Meta) ───────────
const WA_TEMPLATES = {
  task_assigned: 'safari_task_assigned',       // "Hi {{1}}, you've been assigned: {{2}} by {{3}}. Due: {{4}}."
  task_accepted: 'safari_task_accepted',       // "{{1}} accepted the task: {{2}}"
  task_completed: 'safari_task_completed',     // "{{1}} completed: {{2}}"
  client_handover: 'safari_client_handover',   // "Client {{1}} handed to you by {{2}}. Task: {{3}}"
  permission_request: 'safari_perm_request',   // "{{1}} is requesting edit access to your record: {{2}}"
  permission_approved: 'safari_perm_approved', // "{{1}} approved your edit request for: {{2}}"
  permission_denied: 'safari_perm_denied',     // "{{1}} denied your edit request for: {{2}}"
  account_approved: 'safari_acct_approved',    // "Welcome! Your account at {{1}} has been approved."
  account_rejected: 'safari_acct_rejected',    // "Your account request was not approved. Reason: {{1}}"
} as const

type TemplateKey = keyof typeof WA_TEMPLATES

interface SendWhatsAppOptions {
  to: string          // phone number with country code e.g. +254712345678
  template: TemplateKey
  params: string[]    // positional params for template placeholders
  recipientId?: string
  tenantId?: string
  notificationId?: string
}

interface SendEmailOptions {
  to: string
  subject: string
  html: string
  recipientId?: string
  tenantId?: string
  notificationId?: string
}

interface CreateNotificationOptions {
  tenantId: string
  recipientId: string
  senderId?: string
  title: string
  body: string
  type: string
  data?: Record<string, unknown>
}

// ── Delivery log writer ───────────────────────────────────────
async function logDelivery(
  channel: NotificationChannel,
  status: 'queued' | 'sent' | 'delivered' | 'failed',
  opts: {
    notificationId?: string
    recipientId?: string
    tenantId?: string
    provider?: string
    providerId?: string
    error?: string
  }
) {
  try {
    const admin = createAdminSupabase()
    await admin.from('notification_log').insert({
      tenant_id: opts.tenantId,
      notification_id: opts.notificationId,
      recipient_id: opts.recipientId,
      channel,
      status,
      provider: opts.provider,
      provider_id: opts.providerId,
      attempt_count: 1,
      last_error: opts.error ?? null,
      sent_at: ['sent', 'delivered'].includes(status) ? new Date().toISOString() : null,
      failed_at: status === 'failed' ? new Date().toISOString() : null,
    })
  } catch (err) {
    await logger.warn('Failed to write notification log', { extra: { err } })
  }
}

// ── WhatsApp sender ───────────────────────────────────────────
async function sendWhatsApp(opts: SendWhatsAppOptions): Promise<boolean> {
  const provider = process.env.WHATSAPP_PROVIDER ?? 'twilio'

  try {
    let providerId: string | null = null

    if (provider === 'africas_talking') {
      // Africa's Talking — better for Kenya-only numbers
      const res = await fetch('https://api.africastalking.com/version1/messaging', {
        method: 'POST',
        headers: {
          apiKey: process.env.AT_API_KEY!,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          username: process.env.AT_USERNAME!,
          to: opts.to,
          message: buildWhatsAppMessage(opts.template, opts.params),
          from: process.env.AT_SENDER_ID ?? 'SafariSaaS',
        }),
      })
      const data = await res.json()
      providerId = data?.SMSMessageData?.Recipients?.[0]?.messageId
    } else {
      // Twilio WhatsApp Business API (template messages)
      const creds = Buffer.from(
        `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`
      ).toString('base64')

      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${creds}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            From: `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`,
            To: `whatsapp:${opts.to}`,
            // Use content template SID if available, fallback to freeform
            ...(process.env.TWILIO_USE_TEMPLATES === 'true'
              ? {
                  ContentSid: WA_TEMPLATES[opts.template],
                  ContentVariables: JSON.stringify(
                    Object.fromEntries(opts.params.map((v, i) => [String(i + 1), v]))
                  ),
                }
              : { Body: buildWhatsAppMessage(opts.template, opts.params) }),
          }),
        }
      )
      const data = await res.json()
      providerId = data.sid
    }

    await logDelivery('whatsapp', 'sent', {
      ...opts,
      tenantId: opts.tenantId,
      provider,
      providerId: providerId ?? undefined,
    })
    return true
  } catch (err) {
    await logDelivery('whatsapp', 'failed', {
      ...opts,
      tenantId: opts.tenantId,
      provider,
      error: (err as Error).message,
    })
    await logger.warn('WhatsApp delivery failed', {
      tenant_id: opts.tenantId,
      extra: { to: opts.to, template: opts.template, err },
    })
    return false
  }
}

// Build human-readable message from template + params
function buildWhatsAppMessage(template: TemplateKey, params: string[]): string {
  const messages: Record<TemplateKey, string> = {
    task_assigned: `📋 Hi ${params[0]}, you have been assigned a task: *${params[1]}* by ${params[2]}.\nDue: ${params[3]}.\n\nOpen your dashboard: ${process.env.NEXT_PUBLIC_APP_URL}/dashboard/tasks`,
    task_accepted: `✅ ${params[0]} accepted the task: *${params[1]}*`,
    task_completed: `🎉 ${params[0]} completed the task: *${params[1]}*`,
    client_handover: `👤 Client *${params[0]}* has been handed over to you by ${params[1]}.\nTask: ${params[2]}\n\nView in dashboard: ${process.env.NEXT_PUBLIC_APP_URL}/dashboard/tasks`,
    permission_request: `🔐 ${params[0]} is requesting edit access to your record: *${params[1]}*\n\nApprove or deny: ${process.env.NEXT_PUBLIC_APP_URL}/dashboard/permissions`,
    permission_approved: `✅ ${params[0]} approved your edit access request for: *${params[1]}*`,
    permission_denied: `❌ ${params[0]} denied your edit access request for: *${params[1]}*`,
    account_approved: `🎉 Welcome to SafariSaaS! Your account at *${params[0]}* has been approved.\n\nLogin: ${process.env.NEXT_PUBLIC_APP_URL}/auth/login`,
    account_rejected: `Your account request was not approved.\nReason: ${params[0]}\n\nContact your company admin for assistance.`,
  }
  return messages[template]
}

// ── Email sender ──────────────────────────────────────────────
async function sendEmail(opts: SendEmailOptions): Promise<boolean> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `SafariSaaS <no-reply@${process.env.EMAIL_FROM_DOMAIN}>`,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
      }),
    })
    const data = await res.json()

    await logDelivery('email', 'sent', {
      notificationId: opts.notificationId,
      recipientId: opts.recipientId,
      tenantId: opts.tenantId,
      provider: 'resend',
      providerId: data.id,
    })
    return true
  } catch (err) {
    await logDelivery('email', 'failed', {
      notificationId: opts.notificationId,
      recipientId: opts.recipientId,
      tenantId: opts.tenantId,
      provider: 'resend',
      error: (err as Error).message,
    })
    return false
  }
}

// ── In-app notification creator ───────────────────────────────
async function createInAppNotification(
  opts: CreateNotificationOptions
): Promise<string | null> {
  try {
    const admin = createAdminSupabase()
    const { data, error } = await admin
      .from('notifications')
      .insert({
        tenant_id: opts.tenantId,
        recipient_id: opts.recipientId,
        sender_id: opts.senderId ?? null,
        title: opts.title,
        body: opts.body,
        type: opts.type,
        data: opts.data ?? {},
      })
      .select('id')
      .single()

    if (error) throw error

    await logDelivery('in_app', 'delivered', {
      notificationId: data.id,
      recipientId: opts.recipientId,
      tenantId: opts.tenantId,
      provider: 'supabase_realtime',
    })

    return data.id
  } catch (err) {
    await logger.warn('In-app notification failed', { extra: { err } })
    return null
  }
}

// ─────────────────────────────────────────────────────────────
// PUBLIC NOTIFICATION API
// ─────────────────────────────────────────────────────────────

export const notificationService = {
  // Task assigned to user — fires all 3 channels
  async taskAssigned(opts: {
    task: Task
    assignee: User
    assigner: User
    tenantId: string
  }): Promise<void> {
    const { task, assignee, assigner, tenantId } = opts
    const dueDate = task.due_at
      ? new Date(task.due_at).toLocaleDateString('en-KE')
      : 'No deadline'

    // In-app (always fires first)
    const notifId = await createInAppNotification({
      tenantId,
      recipientId: assignee.id,
      senderId: assigner.id,
      title: 'New task assigned to you',
      body: `${assigner.full_name} assigned you: "${task.title}". Due: ${dueDate}`,
      type: 'task_assigned',
      data: { task_id: task.id, assigner_id: assigner.id },
    })

    // WhatsApp + Email in parallel (non-blocking)
    const waNumber = assignee.whatsapp_number
    await Promise.allSettled([
      waNumber
        ? sendWhatsApp({
            to: waNumber,
            template: 'task_assigned',
            params: [assignee.full_name, task.title, assigner.full_name, dueDate],
            recipientId: assignee.id,
            tenantId,
            notificationId: notifId ?? undefined,
          })
        : Promise.resolve(false),

      sendEmail({
        to: assignee.email,
        subject: `New task: ${task.title}`,
        html: buildTaskEmailHtml(task, assignee, assigner, dueDate),
        recipientId: assignee.id,
        tenantId,
        notificationId: notifId ?? undefined,
      }),
    ])

    // Delivery receipt to assigner (in-app only)
    await createInAppNotification({
      tenantId,
      recipientId: assigner.id,
      title: 'Task sent',
      body: `Your task "${task.title}" was sent to ${assignee.full_name}`,
      type: 'task_sent_receipt',
      data: { task_id: task.id, assignee_id: assignee.id },
    })
  },

  // Client handed over — same as task_assigned but different template
  async clientHandover(opts: {
    task: Task
    assignee: User
    assigner: User
    clientName: string
    tenantId: string
  }): Promise<void> {
    const { task, assignee, assigner, clientName, tenantId } = opts

    const notifId = await createInAppNotification({
      tenantId,
      recipientId: assignee.id,
      senderId: assigner.id,
      title: `Client handed over: ${clientName}`,
      body: `${assigner.full_name} handed over client "${clientName}" to you. Task: "${task.title}"`,
      type: 'client_handover',
      data: { task_id: task.id, client_id: task.client_id },
    })

    const waNumber = assignee.whatsapp_number
    await Promise.allSettled([
      waNumber
        ? sendWhatsApp({
            to: waNumber,
            template: 'client_handover',
            params: [clientName, assigner.full_name, task.title],
            recipientId: assignee.id,
            tenantId,
            notificationId: notifId ?? undefined,
          })
        : Promise.resolve(false),

      sendEmail({
        to: assignee.email,
        subject: `Client handover: ${clientName}`,
        html: buildHandoverEmailHtml(task, assignee, assigner, clientName),
        recipientId: assignee.id,
        tenantId,
        notificationId: notifId ?? undefined,
      }),
    ])
  },

  // Permission request to data owner
  async permissionRequest(opts: {
    requester: User
    owner: User
    tableName: string
    recordDescription: string
    permissionId: string
    tenantId: string
  }): Promise<void> {
    const { requester, owner, tableName, recordDescription, permissionId, tenantId } = opts

    const notifId = await createInAppNotification({
      tenantId,
      recipientId: owner.id,
      senderId: requester.id,
      title: 'Edit access requested',
      body: `${requester.full_name} is requesting edit access to: "${recordDescription}"`,
      type: 'permission_request',
      data: { permission_id: permissionId, requester_id: requester.id },
    })

    const waNumber = owner.whatsapp_number
    await Promise.allSettled([
      waNumber
        ? sendWhatsApp({
            to: waNumber,
            template: 'permission_request',
            params: [requester.full_name, recordDescription],
            recipientId: owner.id,
            tenantId,
            notificationId: notifId ?? undefined,
          })
        : Promise.resolve(false),

      sendEmail({
        to: owner.email,
        subject: `Edit access request from ${requester.full_name}`,
        html: buildPermissionRequestEmailHtml(requester, owner, recordDescription, permissionId),
        recipientId: owner.id,
        tenantId,
        notificationId: notifId ?? undefined,
      }),
    ])
  },

  // Account approved
  async accountApproved(opts: {
    user: User
    companyName: string
    tenantId: string
  }): Promise<void> {
    const { user, companyName, tenantId } = opts

    const notifId = await createInAppNotification({
      tenantId,
      recipientId: user.id,
      title: 'Account approved!',
      body: `Your account at ${companyName} has been approved. You can now log in.`,
      type: 'account_approved',
      data: {},
    })

    const waNumber = user.whatsapp_number
    await Promise.allSettled([
      waNumber
        ? sendWhatsApp({
            to: waNumber,
            template: 'account_approved',
            params: [companyName],
            recipientId: user.id,
            tenantId,
            notificationId: notifId ?? undefined,
          })
        : Promise.resolve(false),

      sendEmail({
        to: user.email,
        subject: `Your SafariSaaS account is approved!`,
        html: buildAccountApprovedEmailHtml(user, companyName),
        recipientId: user.id,
        tenantId,
        notificationId: notifId ?? undefined,
      }),
    ])
  },
}

// ── Email HTML builders ───────────────────────────────────────
function emailShell(content: string): string {
  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
    <body style="font-family:system-ui,sans-serif;background:#f9fafb;margin:0;padding:32px">
      <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;padding:40px;border:1px solid #e5e7eb">
        <div style="margin-bottom:32px">
          <img src="${process.env.NEXT_PUBLIC_APP_URL}/logo.png" alt="SafariSaaS" height="36" />
        </div>
        ${content}
        <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0"/>
        <p style="color:#9ca3af;font-size:13px;margin:0">SafariSaaS — Safari Tour Management Platform</p>
      </div>
    </body>
    </html>
  `
}

function buildTaskEmailHtml(task: Task, assignee: User, assigner: User, dueDate: string): string {
  return emailShell(`
    <h2 style="margin:0 0 8px;color:#111827">New task assigned to you</h2>
    <p style="color:#6b7280;margin:0 0 24px">From: <strong>${assigner.full_name}</strong></p>
    <div style="background:#f3f4f6;border-radius:8px;padding:20px;margin-bottom:24px">
      <p style="margin:0 0 8px"><strong>Task:</strong> ${task.title}</p>
      ${task.description ? `<p style="margin:0 0 8px"><strong>Details:</strong> ${task.description}</p>` : ''}
      <p style="margin:0"><strong>Due:</strong> ${dueDate}</p>
    </div>
    <a href="${process.env.NEXT_PUBLIC_APP_URL}/dashboard/tasks/${task.id}"
       style="display:inline-block;background:#10b981;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">
      View Task →
    </a>
  `)
}

function buildHandoverEmailHtml(task: Task, assignee: User, assigner: User, clientName: string): string {
  return emailShell(`
    <h2 style="margin:0 0 8px;color:#111827">Client handed over to you</h2>
    <p style="color:#6b7280;margin:0 0 24px">From: <strong>${assigner.full_name}</strong></p>
    <div style="background:#f3f4f6;border-radius:8px;padding:20px;margin-bottom:24px">
      <p style="margin:0 0 8px"><strong>Client:</strong> ${clientName}</p>
      <p style="margin:0"><strong>Task:</strong> ${task.title}</p>
    </div>
    <a href="${process.env.NEXT_PUBLIC_APP_URL}/dashboard/tasks/${task.id}"
       style="display:inline-block;background:#10b981;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">
      View Task →
    </a>
  `)
}

function buildPermissionRequestEmailHtml(
  requester: User,
  owner: User,
  recordDescription: string,
  permissionId: string
): string {
  return emailShell(`
    <h2 style="margin:0 0 8px;color:#111827">Edit access request</h2>
    <p style="color:#6b7280;margin:0 0 24px"><strong>${requester.full_name}</strong> is requesting edit access to one of your records.</p>
    <div style="background:#fef3c7;border-radius:8px;padding:20px;margin-bottom:24px;border:1px solid #fde68a">
      <p style="margin:0"><strong>Record:</strong> ${recordDescription}</p>
    </div>
    <div style="display:flex;gap:12px">
      <a href="${process.env.NEXT_PUBLIC_APP_URL}/dashboard/permissions/${permissionId}/approve"
         style="display:inline-block;background:#10b981;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">
        Approve Access
      </a>
      <a href="${process.env.NEXT_PUBLIC_APP_URL}/dashboard/permissions/${permissionId}/deny"
         style="display:inline-block;background:#ef4444;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">
        Deny
      </a>
    </div>
  `)
}

function buildAccountApprovedEmailHtml(user: User, companyName: string): string {
  return emailShell(`
    <h2 style="margin:0 0 8px;color:#111827">Welcome to SafariSaaS! 🎉</h2>
    <p style="color:#6b7280;margin:0 0 24px">Your account at <strong>${companyName}</strong> has been approved.</p>
    <a href="${process.env.NEXT_PUBLIC_APP_URL}/auth/login"
       style="display:inline-block;background:#10b981;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">
      Log In Now →
    </a>
  `)
}
