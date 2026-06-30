// ============================================================
// Owner-only API routes (your personal dashboard)
// All routes check OWNER_EMAIL env var — no role can access these
// GET /api/owner/health         — platform health across all tenants
// GET /api/owner/errors         — all error logs, filterable
// PATCH /api/owner/errors/[id]  — resolve / acknowledge
// GET /api/owner/tenants        — all tenants with metrics
// GET /api/owner/audit          — cross-tenant audit log
// GET /api/owner/revenue        — MRR, seat counts, plan breakdown
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createAdminSupabase } from '@/lib/supabase/client'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  ok, err, notFound, serverError,
} from '@/lib/security/guard'

// ── Owner auth check ──────────────────────────────────────────
async function requireOwner(req: NextRequest): Promise<boolean> {
  const supabase = await createServerSupabase()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return false
  return session.user.email === process.env.OWNER_EMAIL
}

function ownerRoute(
  handler: (req: NextRequest) => Promise<Response>
) {
  return async (req: NextRequest) => {
    const isOwner = await requireOwner(req)
    if (!isOwner) {
      return err('FORBIDDEN', 'Owner access only', 403)
    }
    try {
      return await handler(req)
    } catch (e) {
      console.error('[Owner API Error]', e)
      return serverError()
    }
  }
}

// ── GET /api/owner/health ─────────────────────────────────────
export const getPlatformHealth = ownerRoute(async (req: NextRequest) => {
  const admin = createAdminSupabase()

  const { data, error } = await admin
    .from('v_platform_health' as 'tenants')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) throw new Error(error.message)

  // Aggregate stats
  const stats = {
    total_tenants: data?.length ?? 0,
    active_tenants: data?.filter((t: Record<string, unknown>) => t.is_active && !t.is_suspended).length ?? 0,
    suspended_tenants: data?.filter((t: Record<string, unknown>) => t.is_suspended).length ?? 0,
    total_users: data?.reduce((sum: number, t: Record<string, unknown>) => sum + ((t.active_users as number) ?? 0), 0) ?? 0,
    total_bookings: data?.reduce((sum: number, t: Record<string, unknown>) => sum + ((t.total_bookings as number) ?? 0), 0) ?? 0,
    open_errors: data?.reduce((sum: number, t: Record<string, unknown>) => sum + ((t.open_errors as number) ?? 0), 0) ?? 0,
  }

  return ok({ tenants: data, stats })
})

// ── GET /api/owner/errors ─────────────────────────────────────
export const getErrors = ownerRoute(async (req: NextRequest) => {
  const admin = createAdminSupabase()
  const url = new URL(req.url)
  const severity = url.searchParams.get('severity')
  const status = url.searchParams.get('status') ?? 'open'
  const tenantId = url.searchParams.get('tenant_id')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
  const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 50))
  const offset = (page - 1) * perPage

  let query = admin
    .from('error_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + perPage - 1)

  if (severity) query = query.eq('severity', severity)
  if (status !== 'all') query = query.eq('status', status)
  if (tenantId) query = query.eq('tenant_id', tenantId)
  if (from) query = query.gte('created_at', from)
  if (to) query = query.lte('created_at', to)

  const { data, error, count } = await query
  if (error) throw new Error(error.message)

  return ok({ items: data, total: count, page, per_page: perPage })
})

// ── PATCH /api/owner/errors/[id] ─────────────────────────────
const resolveSchema = z.object({
  status: z.enum(['in_progress', 'resolved']),
  note: z.string().max(1000).optional(),
})

export const resolveError = (id: string) =>
  ownerRoute(async (req: NextRequest) => {
    const admin = createAdminSupabase()
    const body = await req.json()
    const parsed = resolveSchema.safeParse(body)
    if (!parsed.success) return err('VALIDATION_ERROR', 'Invalid body', 422)

    const updateData: Record<string, unknown> = { status: parsed.data.status }
    if (parsed.data.status === 'resolved') {
      updateData.resolved_at = new Date().toISOString()
    }

    const { data, error } = await admin
      .from('error_logs')
      .update(updateData)
      .eq('id', id)
      .select()
      .single()

    if (error || !data) return notFound('Error log')
    return ok(data)
  })

// ── GET /api/owner/tenants ────────────────────────────────────
export const getTenants = ownerRoute(async (req: NextRequest) => {
  const admin = createAdminSupabase()
  const url = new URL(req.url)
  const search = url.searchParams.get('search')
  const plan = url.searchParams.get('plan_tier')
  const suspended = url.searchParams.get('suspended')

  let query = admin
    .from('tenants')
    .select(`
      id, name, slug, email, phone, country,
      plan_type, plan_tier, seat_limit, seats_used,
      is_active, is_suspended, suspended_reason,
      trial_ends_at, created_at, updated_at
    `)
    .order('created_at', { ascending: false })

  if (search) query = query.ilike('name', `%${search}%`)
  if (plan) query = query.eq('plan_tier', plan)
  if (suspended === 'true') query = query.eq('is_suspended', true)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return ok(data)
})

// ── PATCH /api/owner/tenants/[id] — suspend/activate ─────────
const tenantUpdateSchema = z.object({
  is_suspended: z.boolean().optional(),
  suspended_reason: z.string().max(500).optional(),
  is_active: z.boolean().optional(),
  plan_tier: z.enum(['starter', 'professional', 'agency']).optional(),
  seat_limit: z.number().int().positive().nullable().optional(),
})

export const updateTenant = (id: string) =>
  ownerRoute(async (req: NextRequest) => {
    const admin = createAdminSupabase()
    const body = await req.json()
    const parsed = tenantUpdateSchema.safeParse(body)
    if (!parsed.success) return err('VALIDATION_ERROR', 'Invalid body', 422)

    const { data, error } = await admin
      .from('tenants')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single()

    if (error || !data) return notFound('Tenant')
    return ok(data)
  })

// ── GET /api/owner/audit — cross-tenant audit log ─────────────
export const getGlobalAudit = ownerRoute(async (req: NextRequest) => {
  const admin = createAdminSupabase()
  const url = new URL(req.url)
  const tenantId = url.searchParams.get('tenant_id')
  const userId = url.searchParams.get('user_id')
  const action = url.searchParams.get('action')
  const table = url.searchParams.get('table')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
  const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 50))
  const offset = (page - 1) * perPage

  let query = admin
    .from('audit_logs')
    .select(`
      id, action, table_name, record_id, diff,
      ip_address, user_role, user_email, created_at,
      tenant:tenants(id, name),
      user:users(id, full_name, email, role)
    `, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + perPage - 1)

  if (tenantId) query = query.eq('tenant_id', tenantId)
  if (userId) query = query.eq('user_id', userId)
  if (action) query = query.eq('action', action)
  if (table) query = query.eq('table_name', table)
  if (from) query = query.gte('created_at', from)
  if (to) query = query.lte('created_at', to)

  const { data, error, count } = await query
  if (error) throw new Error(error.message)

  return ok({ items: data, total: count, page, per_page: perPage })
})

// ── GET /api/owner/revenue ────────────────────────────────────
export const getRevenue = ownerRoute(async (req: NextRequest) => {
  const admin = createAdminSupabase()

  // Plan distribution
  const { data: planDist } = await admin
    .from('tenants')
    .select('plan_tier, plan_type, seats_used, seat_limit, is_active')
    .eq('is_active', true)

  // Recent billing events
  const { data: billing } = await admin
    .from('billing_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100)

  // Seat utilisation
  const seatStats = planDist?.reduce(
    (acc, t: Record<string, unknown>) => {
      const tier = t.plan_tier as string
      if (!acc[tier]) acc[tier] = { count: 0, seats_used: 0 }
      acc[tier].count++
      acc[tier].seats_used += (t.seats_used as number) ?? 0
      return acc
    },
    {} as Record<string, { count: number; seats_used: number }>
  )

  return ok({ plan_distribution: planDist, billing_events: billing, seat_stats: seatStats })
})
