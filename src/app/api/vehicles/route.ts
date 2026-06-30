// ============================================================
// Vehicles & Guides API — CRUD + availability
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, created, notFound, forbidden, err,
  type RouteContext,
} from '@/lib/security/guard'

const vehicleSchema = z.object({
  name: z.string().min(2).max(200),
  plate: z.string().max(20).optional(),
  type: z.string().min(2).max(100),
  capacity: z.number().int().min(1).max(100),
  daily_rate: z.number().min(0).optional(),
  currency: z.string().length(3).default('KES'),
  status: z.enum(['available', 'assigned', 'maintenance', 'retired']).default('available'),
  notes: z.string().max(1000).optional(),
})

const guideSchema = z.object({
  full_name: z.string().min(2).max(200),
  phone: z.string().max(20).optional(),
  email: z.string().email().optional(),
  languages: z.array(z.string()).optional(),
  specialisations: z.array(z.string()).optional(),
  daily_rate: z.number().min(0).optional(),
  currency: z.string().length(3).default('KES'),
  status: z.enum(['available', 'assigned', 'off_duty', 'inactive']).default('available'),
  notes: z.string().max(1000).optional(),
})

// ── Vehicles ──────────────────────────────────────────────────
export const getVehicles = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const status = url.searchParams.get('status')
    const available_from = url.searchParams.get('available_from')
    const available_to = url.searchParams.get('available_to')

    let query = supabase
      .from('vehicles')
      .select('*')
      .is('deleted_at', null)
      .order('name')

    if (status) query = query.eq('status', status)

    const { data: vehicles, error } = await query
    if (error) throw new Error(error.message)

    // If date range provided, filter out assigned vehicles
    if (available_from && available_to && vehicles) {
      const { data: assignments } = await supabase
        .from('booking_assignments')
        .select('vehicle_id')
        .lte('start_date', available_to)
        .gte('end_date', available_from)
        .not('vehicle_id', 'is', null)

      const assignedIds = new Set((assignments ?? []).map((a: { vehicle_id: string }) => a.vehicle_id))
      return ok(vehicles.filter((v: { id: string }) => !assignedIds.has(v.id)))
    }

    return ok(vehicles)
  }
)

export const createVehicle = guard(
  { allowedRoles: ['director', 'admin'], schema: vehicleSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data, error } = await supabase
      .from('vehicles')
      .insert({ ...(body as object), tenant_id: ctx.user.tenant_id, created_by: ctx.user.id })
      .select().single()
    if (error) throw new Error(error.message)
    return created(data)
  }
)

export const updateVehicle = (id: string) => guard(
  { allowedRoles: ['director', 'admin'], schema: vehicleSchema.partial() },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data, error } = await supabase
      .from('vehicles')
      .update({ ...(body as object), updated_by: ctx.user.id })
      .eq('id', id).select().single()
    if (error || !data) return notFound('Vehicle')
    return ok(data)
  }
)

export const deleteVehicle = (id: string) => guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    await supabase.from('vehicles').update({
      deleted_at: new Date().toISOString(), deleted_by: ctx.user.id,
    }).eq('id', id)
    return ok({ message: 'Vehicle deleted' })
  }
)

// ── Guides ────────────────────────────────────────────────────
export const getGuides = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const status = url.searchParams.get('status')

    let query = supabase
      .from('guides')
      .select('*')
      .is('deleted_at', null)
      .order('full_name')

    if (status) query = query.eq('status', status)

    const { data, error } = await query
    if (error) throw new Error(error.message)
    return ok(data)
  }
)

export const createGuide = guard(
  { allowedRoles: ['director', 'admin'], schema: guideSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data, error } = await supabase
      .from('guides')
      .insert({ ...(body as object), tenant_id: ctx.user.tenant_id, created_by: ctx.user.id })
      .select().single()
    if (error) throw new Error(error.message)
    return created(data)
  }
)
