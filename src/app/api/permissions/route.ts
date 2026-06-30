// ============================================================
// POST   /api/permissions              — request edit access
// GET    /api/permissions              — list permissions (owner sees own, director sees all)
// PATCH  /api/permissions/[id]/approve — owner approves
// PATCH  /api/permissions/[id]/deny    — owner denies
// DELETE /api/permissions/[id]         — owner revokes granted access
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/client'
import { notificationService } from '@/lib/notifications/service'
import {
  guard, ok, created, notFound, forbidden, err,
  type RouteContext,
} from '@/lib/security/guard'

const requestSchema = z.object({
  record_id: z.string().uuid(),
  table_name: z.string().min(2).max(100),
  record_description: z.string().min(2).max(300), // human-readable e.g. "Booking BKG-2024-001"
})

const respondSchema = z.object({
  action: z.enum(['approve', 'deny']),
  denial_reason: z.string().max(500).optional(),
  expires_hours: z.number().int().min(1).max(72).default(24), // grant window
})

// ── POST /api/permissions — request access ────────────────────
export const POST = guard(
  { schema: requestSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const admin = createAdminSupabase()
    const data = body as typeof requestSchema._type

    // Find who owns the record (created_by)
    const tableMap: Record<string, string> = {
      bookings: 'bookings', clients: 'clients', invoices: 'invoices',
      itineraries: 'itineraries', costing_sheets: 'costing_sheets', tasks: 'tasks',
    }

    if (!tableMap[data.table_name]) {
      return err('INVALID_TABLE', 'Permission requests not supported for this resource', 400)
    }

    // Dynamic query to get record owner
    const { data: record, error: recordError } = await (supabase as unknown as {
      from: (t: string) => { select: (f: string) => { eq: (k: string, v: string) => { single: () => Promise<{ data: { created_by: string; tenant_id: string } | null; error: unknown }> } } }
    }).from(data.table_name)
      .select('created_by, tenant_id')
      .eq('id', data.record_id)
      .single()

    if (recordError || !record) return notFound('Record')

    // Can't request permission on your own record
    if (record.created_by === ctx.user.id) {
      return err('OWN_RECORD', 'You already own this record', 400)
    }

    // Check no pending request already exists
    const { data: existing } = await supabase
      .from('record_permissions')
      .select('id, status')
      .eq('record_id', data.record_id)
      .eq('requester_id', ctx.user.id)
      .eq('status', 'pending')
      .single()

    if (existing) {
      return err('ALREADY_PENDING', 'A permission request is already pending for this record', 409)
    }

    // Check no active approved permission
    const { data: active } = await supabase
      .from('record_permissions')
      .select('id, expires_at')
      .eq('record_id', data.record_id)
      .eq('requester_id', ctx.user.id)
      .eq('status', 'approved')
      .gt('expires_at', new Date().toISOString())
      .single()

    if (active) {
      return err('ALREADY_GRANTED', 'You already have active edit access to this record', 409)
    }

    // Get record owner details
    const { data: owner } = await supabase
      .from('users')
      .select('id, full_name, email, whatsapp_number')
      .eq('id', record.created_by)
      .single()

    if (!owner) return notFound('Record owner')

    // Create permission request
    const { data: permission, error: permError } = await admin
      .from('record_permissions')
      .insert({
        tenant_id: ctx.user.tenant_id,
        requester_id: ctx.user.id,
        owner_id: record.created_by,
        table_name: data.table_name,
        record_id: data.record_id,
        status: 'pending',
        requested_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (permError || !permission) throw new Error(permError?.message ?? 'Failed to create request')

    // Get requester details for notification
    const { data: requester } = await supabase
      .from('users')
      .select('id, full_name, email, whatsapp_number')
      .eq('id', ctx.user.id)
      .single()

    // Notify owner
    if (requester && owner) {
      notificationService.permissionRequest({
        requester: requester as Parameters<typeof notificationService.permissionRequest>[0]['requester'],
        owner: owner as Parameters<typeof notificationService.permissionRequest>[0]['owner'],
        tableName: data.table_name,
        recordDescription: data.record_description,
        permissionId: permission.id,
        tenantId: ctx.user.tenant_id,
      }).catch(console.error)
    }

    return created({
      permission_id: permission.id,
      message: `Edit access request sent to ${owner.full_name}. You will be notified when they respond.`,
    })
  }
)

// ── GET /api/permissions ──────────────────────────────────────
export const GET = guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const url = ctx.req.nextUrl
  const status = url.searchParams.get('status')

  let query = supabase
    .from('record_permissions')
    .select(`
      *,
      requester:users!record_permissions_requester_id_fkey(id, full_name, email, role),
      owner:users!record_permissions_owner_id_fkey(id, full_name, email)
    `)
    .order('created_at', { ascending: false })

  // Director sees all; others see only their own (as requester or owner)
  if (ctx.user.role !== 'director') {
    query = query.or(`requester_id.eq.${ctx.user.id},owner_id.eq.${ctx.user.id}`)
  }

  if (status) query = query.eq('status', status)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return ok(data)
})

// ── PATCH /api/permissions/[id]/respond ──────────────────────
export const respondToPermission = (id: string) => guard(
  { schema: respondSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const admin = createAdminSupabase()
    const data = body as typeof respondSchema._type

    // Fetch the permission
    const { data: permission } = await supabase
      .from('record_permissions')
      .select(`
        *,
        requester:users!record_permissions_requester_id_fkey(id, full_name, email, whatsapp_number),
        owner:users!record_permissions_owner_id_fkey(id, full_name, email)
      `)
      .eq('id', id)
      .single()

    if (!permission) return notFound('Permission request')

    // Only the record owner can respond
    if (permission.owner_id !== ctx.user.id) {
      return forbidden('Only the record owner can respond to this request')
    }

    if (permission.status !== 'pending') {
      return err('ALREADY_RESPONDED', 'This request has already been responded to', 400)
    }

    const now = new Date()
    const updateData: Record<string, unknown> = {
      responded_at: now.toISOString(),
      updated_at: now.toISOString(),
    }

    if (data.action === 'approve') {
      const expiresAt = new Date(now.getTime() + data.expires_hours * 60 * 60 * 1000)
      updateData.status = 'approved'
      updateData.granted_at = now.toISOString()
      updateData.expires_at = expiresAt.toISOString()
    } else {
      updateData.status = 'denied'
      updateData.denial_reason = data.denial_reason ?? null
    }

    const { data: updated, error } = await admin
      .from('record_permissions')
      .update(updateData)
      .eq('id', id)
      .select()
      .single()

    if (error) throw new Error(error.message)

    // Notify requester of outcome
    const requester = (permission as { requester: { id: string; full_name: string; email: string; whatsapp_number: string } }).requester
    const owner = (permission as { owner: { id: string; full_name: string; email: string } }).owner

    if (requester) {
      const templateKey = data.action === 'approve' ? 'permission_approved' : 'permission_denied'
      await admin.from('notifications').insert({
        tenant_id: ctx.user.tenant_id,
        recipient_id: requester.id,
        sender_id: ctx.user.id,
        title: data.action === 'approve' ? 'Edit access granted' : 'Edit access denied',
        body: data.action === 'approve'
          ? `${owner?.full_name} approved your edit access request.`
          : `${owner?.full_name} denied your edit access request. ${data.denial_reason ?? ''}`,
        type: `permission_${data.action}d`,
        data: { permission_id: id },
      }).catch(console.error)
    }

    return ok({
      permission: updated,
      message: data.action === 'approve'
        ? `Edit access granted for ${data.expires_hours} hours.`
        : 'Edit access denied.',
    })
  }
)

// ── DELETE /api/permissions/[id] — revoke ─────────────────────
export const revokePermission = (id: string) => guard(
  {},
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const admin = createAdminSupabase()

    const { data: permission } = await supabase
      .from('record_permissions')
      .select('id, owner_id, requester_id, status')
      .eq('id', id)
      .single()

    if (!permission) return notFound('Permission')

    // Only owner or director can revoke
    if (permission.owner_id !== ctx.user.id && ctx.user.role !== 'director') {
      return forbidden('Only the record owner can revoke access')
    }

    if (permission.status !== 'approved') {
      return err('NOT_ACTIVE', 'This permission is not currently active', 400)
    }

    await admin.from('record_permissions')
      .update({
        status: 'revoked',
        revoked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)

    // Notify requester
    await admin.from('notifications').insert({
      tenant_id: ctx.user.tenant_id,
      recipient_id: permission.requester_id,
      sender_id: ctx.user.id,
      title: 'Edit access revoked',
      body: 'Your edit access to a record has been revoked.',
      type: 'permission_revoked',
      data: { permission_id: id },
    }).catch(console.error)

    return ok({ message: 'Edit access revoked successfully.' })
  }
)
