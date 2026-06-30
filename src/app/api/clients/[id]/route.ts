// /api/clients/[id]
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, notFound, forbidden, schemas, err,
  type RouteContext,
} from '@/lib/security/guard'

type Params = { params: Promise<{ id: string }> }

export const GET = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const { data, error } = await supabase
      .from('clients')
      .select(`
        *,
        assignee:users!clients_assigned_to_fkey(id, full_name, role, email),
        creator:users!clients_created_by_fkey(id, full_name, role),
        interactions:client_interactions(*, creator:users!client_interactions_created_by_fkey(id, full_name)),
        bookings(id, reference, status, travel_start, travel_end, pax_adults, pax_children)
      `)
      .eq('id', id)
      .is('deleted_at', null)
      .single()

    if (error || !data) return notFound('Client')

    if (ctx.user.role === 'user' && data.created_by !== ctx.user.id && data.assigned_to !== ctx.user.id) {
      return forbidden()
    }
    return ok(data)
  })(req)
}

export const PATCH = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({ schema: schemas.client.partial() }, async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data: existing } = await supabase
      .from('clients').select('id, created_by').eq('id', id).is('deleted_at', null).single()
    if (!existing) return notFound('Client')

    if (ctx.user.role !== 'director' && existing.created_by !== ctx.user.id) {
      const { data: perm } = await supabase
        .from('record_permissions')
        .select('id').eq('record_id', id).eq('requester_id', ctx.user.id)
        .eq('status', 'approved').gt('expires_at', new Date().toISOString()).single()
      if (!perm) return forbidden('No edit permission for this record')
    }

    const { data, error } = await supabase
      .from('clients')
      .update({ ...(body as object), updated_by: ctx.user.id })
      .eq('id', id).select().single()
    if (error) throw new Error(error.message)
    return ok(data)
  })(req)
}

export const DELETE = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const { data: existing } = await supabase
      .from('clients').select('id, created_by').eq('id', id).is('deleted_at', null).single()
    if (!existing) return notFound('Client')
    if (ctx.user.role !== 'director' && existing.created_by !== ctx.user.id) {
      return forbidden('You can only delete your own records')
    }
    await supabase.from('clients').update({
      deleted_at: new Date().toISOString(), deleted_by: ctx.user.id,
    }).eq('id', id)
    return ok({ message: 'Client moved to trash. Permanently deleted in 24 hours.' })
  })(req)
}

// POST /api/clients/[id]/interactions
const interactionSchema = z.object({
  type: z.enum(['call', 'email', 'whatsapp', 'meeting', 'note']),
  summary: z.string().min(3).max(2000),
  outcome: z.string().max(500).optional(),
  next_action: z.string().max(500).optional(),
  next_action_at: z.string().datetime().optional(),
})

export const postInteraction = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({ schema: interactionSchema }, async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data: client } = await supabase
      .from('clients').select('id').eq('id', id).is('deleted_at', null).single()
    if (!client) return notFound('Client')

    const { data, error } = await supabase
      .from('client_interactions')
      .insert({ ...(body as object), client_id: id, tenant_id: ctx.user.tenant_id, created_by: ctx.user.id })
      .select().single()
    if (error) throw new Error(error.message)
    return ok(data)
  })(req)
}
