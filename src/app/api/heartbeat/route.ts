// ============================================================
// POST /api/heartbeat
// Called every 60 seconds by frontend while tab is open
// Updates session.last_heartbeat_at — powers idleness detection
// ============================================================
import { NextRequest } from 'next/server'
import { createAdminSupabase } from '@/lib/supabase/client'
import { guard, ok, type RouteContext } from '@/lib/security/guard'

export const POST = guard(
  { method: 'POST' },
  async (ctx: RouteContext) => {
    const admin = createAdminSupabase()
    const now = new Date().toISOString()
    const route = ctx.req.nextUrl.searchParams.get('route') ?? null

    // Update session last_heartbeat_at
    await admin
      .from('sessions')
      .update({ last_heartbeat_at: now })
      .eq('user_id', ctx.user.id)
      .eq('is_active', true)

    // Write heartbeat row (for director timeline drill-down)
    await admin.from('heartbeats').insert({
      user_id: ctx.user.id,
      tenant_id: ctx.user.tenant_id,
      route,
      pinged_at: now,
    })

    // Update user.last_seen_at
    await admin
      .from('users')
      .update({ last_seen_at: now })
      .eq('id', ctx.user.id)

    return ok({ pinged_at: now })
  }
)
