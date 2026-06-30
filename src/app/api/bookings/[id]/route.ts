// ============================================================
// /api/bookings/[id]
// ============================================================
import { NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, notFound, forbidden, schemas,
  type RouteContext,
} from '@/lib/security/guard'

type Params = { params: Promise<{ id: string }> }

// ── GET /api/bookings/[id] ────────────────────────────────────
export const GET = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data, error } = await supabase
      .from('bookings')
      .select(`
        *,
        client:clients(*),
        itinerary:itineraries(*),
        assignee:users!bookings_assigned_to_fkey(id, full_name, role, email),
        creator:users!bookings_created_by_fkey(id, full_name, role)
      `)
      .eq('id', id)
      .is('deleted_at', null)
      .single()

    if (error || !data) return notFound('Booking')

    // Users can only see own or assigned bookings
    if (
      ctx.user.role === 'user' &&
      data.created_by !== ctx.user.id &&
      data.assigned_to !== ctx.user.id
    ) {
      return forbidden()
    }

    return ok(data)
  })(req)
}

// ── PATCH /api/bookings/[id] ──────────────────────────────────
export const PATCH = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard(
    { schema: schemas.booking.partial() },
    async (ctx: RouteContext, body) => {
      const supabase = await createServerSupabase()

      // Fetch existing to check ownership
      const { data: existing } = await supabase
        .from('bookings')
        .select('id, created_by, tenant_id')
        .eq('id', id)
        .is('deleted_at', null)
        .single()

      if (!existing) return notFound('Booking')

      // Ownership: user can only edit own; admin cannot edit other users' records
      // unless they have a record_permission
      if (
        ctx.user.role !== 'director' &&
        existing.created_by !== ctx.user.id
      ) {
        // Check for approved permission
        const { data: perm } = await supabase
          .from('record_permissions')
          .select('id, status, expires_at')
          .eq('record_id', id)
          .eq('requester_id', ctx.user.id)
          .eq('status', 'approved')
          .gt('expires_at', new Date().toISOString())
          .single()

        if (!perm) return forbidden('You do not own this record and have no edit permission')
      }

      const { data, error } = await supabase
        .from('bookings')
        .update({
          ...(body as object),
          updated_by: ctx.user.id,
        })
        .eq('id', id)
        .select()
        .single()

      if (error) throw new Error(error.message)
      return ok(data)
    }
  )(req)
}

// ── DELETE /api/bookings/[id] — soft delete ───────────────────
export const DELETE = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data: existing } = await supabase
      .from('bookings')
      .select('id, created_by')
      .eq('id', id)
      .is('deleted_at', null)
      .single()

    if (!existing) return notFound('Booking')

    // Only creator or director can delete
    if (ctx.user.role !== 'director' && existing.created_by !== ctx.user.id) {
      return forbidden('You can only delete your own records')
    }

    const { error } = await supabase
      .from('bookings')
      .update({
        deleted_at: new Date().toISOString(),
        deleted_by: ctx.user.id,
      })
      .eq('id', id)

    if (error) throw new Error(error.message)
    return ok({ message: 'Booking moved to trash. Will be permanently deleted in 24 hours.' })
  })(req)
}
