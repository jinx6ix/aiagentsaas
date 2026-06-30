// ============================================================
// POST  /api/clients          — create client
// GET   /api/clients          — list clients
// GET   /api/clients/[id]     — single client with interactions
// PATCH /api/clients/[id]     — update (ownership enforced)
// DELETE /api/clients/[id]    — soft delete
// POST  /api/clients/[id]/interactions — add interaction log
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, created, notFound, forbidden, schemas,
  type RouteContext,
} from '@/lib/security/guard'

// ── POST /api/clients ─────────────────────────────────────────
export const POST = guard(
  { schema: schemas.client },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()

    // Pass form_opened_at for fake data detection
    const rawBody = body as typeof schemas.client._type & { form_opened_at?: string }
    await supabase.rpc('set_config', {
      setting: 'app.form_opened_at',
      value: rawBody.form_opened_at ?? new Date(Date.now() - 10000).toISOString(),
      is_local: true,
    }).catch(() => {})

    const { data, error } = await supabase
      .from('clients')
      .insert({
        ...body as object,
        tenant_id: ctx.user.tenant_id,
        created_by: ctx.user.id,
      })
      .select()
      .single()

    if (error) throw new Error(error.message)
    return created(data)
  }
)

// ── GET /api/clients ──────────────────────────────────────────
export const GET = guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const url = ctx.req.nextUrl
  const search = url.searchParams.get('search')
  const assignedTo = url.searchParams.get('assigned_to')
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
  const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 20))
  const from = (page - 1) * perPage

  let query = supabase
    .from('clients')
    .select(`
      *,
      assignee:users!clients_assigned_to_fkey(id, full_name, role),
      creator:users!clients_created_by_fkey(id, full_name)
    `, { count: 'exact' })
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .range(from, from + perPage - 1)

  if (ctx.user.role === 'user') {
    query = query.or(`created_by.eq.${ctx.user.id},assigned_to.eq.${ctx.user.id}`)
  }
  if (search) {
    query = query.or(`full_name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%`)
  }
  if (assignedTo) query = query.eq('assigned_to', assignedTo)

  const { data, error, count } = await query
  if (error) throw new Error(error.message)
  return ok({ items: data, total: count, page, per_page: perPage })
})
