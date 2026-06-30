// ============================================================
// GET /api/monitoring/activity     — live activity feed
// GET /api/monitoring/idle         — idle users
// GET /api/monitoring/flags        — fake data flags
// PATCH /api/monitoring/flags/[id] — dismiss or escalate flag
// GET /api/monitoring/audit        — audit trail with filters
// GET /api/monitoring/sessions     — active sessions
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, notFound, schemas,
  type RouteContext,
} from '@/lib/security/guard'

// ── GET /api/monitoring/activity ─────────────────────────────
export const getActivity = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const userId = url.searchParams.get('user_id')
    const table = url.searchParams.get('table')
    const action = url.searchParams.get('action')
    const from = url.searchParams.get('from')
    const to = url.searchParams.get('to')
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 50))
    const offset = (page - 1) * perPage

    let query = supabase
      .from('audit_logs')
      .select(`
        id, action, table_name, record_id, diff,
        ip_address, created_at, user_role, user_email,
        user:users(id, full_name, role)
      `, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + perPage - 1)

    // Admins can't see director actions
    if (ctx.user.role === 'admin') {
      query = query.neq('user_role', 'director')
    }

    if (userId) query = query.eq('user_id', userId)
    if (table) query = query.eq('table_name', table)
    if (action) query = query.eq('action', action)
    if (from) query = query.gte('created_at', from)
    if (to) query = query.lte('created_at', to)

    const { data, error, count } = await query
    if (error) throw new Error(error.message)

    return ok({ items: data, total: count, page, per_page: perPage })
  }
)

// ── GET /api/monitoring/idle ──────────────────────────────────
export const getIdleUsers = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data, error } = await supabase
      .from('v_idle_users' as 'sessions')
      .select('*')
      .eq('tenant_id', ctx.user.tenant_id)
      .order('idle_minutes', { ascending: false })

    if (error) throw new Error(error.message)
    return ok(data)
  }
)

// ── GET /api/monitoring/flags ─────────────────────────────────
export const getFlags = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const status = url.searchParams.get('status') ?? 'open'
    const userId = url.searchParams.get('user_id')

    let query = supabase
      .from('data_flags')
      .select(`
        *,
        user:users!data_flags_user_id_fkey(id, full_name, email, role),
        reviewer:users!data_flags_reviewed_by_fkey(id, full_name)
      `)
      .order('created_at', { ascending: false })

    if (status !== 'all') query = query.eq('status', status)
    if (userId) query = query.eq('user_id', userId)

    const { data, error } = await query
    if (error) throw new Error(error.message)
    return ok(data)
  }
)

// ── PATCH /api/monitoring/flags/[id] ─────────────────────────
const flagUpdateSchema = z.object({
  status: z.enum(['dismissed', 'escalated']),
  review_note: z.string().max(1000).optional(),
})

export const updateFlag = (id: string) =>
  guard(
    { allowedRoles: ['director', 'admin'], schema: flagUpdateSchema },
    async (ctx: RouteContext, body) => {
      const supabase = await createServerSupabase()
      const data = body as typeof flagUpdateSchema._type

      const { data: flag } = await supabase
        .from('data_flags')
        .select('id')
        .eq('id', id)
        .single()

      if (!flag) return notFound('Flag')

      const { data: updated, error } = await supabase
        .from('data_flags')
        .update({
          status: data.status,
          review_note: data.review_note,
          reviewed_by: ctx.user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single()

      if (error) throw new Error(error.message)
      return ok(updated)
    }
  )

// ── GET /api/monitoring/sessions ─────────────────────────────
export const getSessions = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const userId = url.searchParams.get('user_id')
    const active = url.searchParams.get('active')

    let query = supabase
      .from('sessions')
      .select(`
        *,
        user:users(id, full_name, email, role)
      `)
      .order('logged_in_at', { ascending: false })
      .limit(100)

    if (active === 'true') query = query.eq('is_active', true)
    if (userId) query = query.eq('user_id', userId)

    const { data, error } = await query
    if (error) throw new Error(error.message)
    return ok(data)
  }
)

// ── GET /api/monitoring/user/[id]/timeline ────────────────────
export const getUserTimeline = (userId: string) =>
  guard(
    { allowedRoles: ['director', 'admin'] },
    async (ctx: RouteContext) => {
      const supabase = await createServerSupabase()
      const url = ctx.req.nextUrl
      const date = url.searchParams.get('date') ?? new Date().toISOString().split('T')[0]
      const dayStart = `${date}T00:00:00Z`
      const dayEnd = `${date}T23:59:59Z`

      // Get all audit actions for this user on this day
      const { data: actions } = await supabase
        .from('audit_logs')
        .select('id, action, table_name, record_id, diff, created_at')
        .eq('user_id', userId)
        .gte('created_at', dayStart)
        .lte('created_at', dayEnd)
        .order('created_at', { ascending: true })

      // Get heartbeats for this day (active minutes)
      const { data: heartbeats } = await supabase
        .from('heartbeats')
        .select('pinged_at, route')
        .eq('user_id', userId)
        .gte('pinged_at', dayStart)
        .lte('pinged_at', dayEnd)
        .order('pinged_at', { ascending: true })

      // Get session for the day
      const { data: sessions } = await supabase
        .from('sessions')
        .select('logged_in_at, logged_out_at, last_heartbeat_at, device, ip_address')
        .eq('user_id', userId)
        .gte('logged_in_at', dayStart)
        .lte('logged_in_at', dayEnd)

      return ok({ actions, heartbeats, sessions, date })
    }
  )
