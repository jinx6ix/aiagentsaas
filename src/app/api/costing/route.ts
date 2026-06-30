// ============================================================
// SafariSaaS — Costing Engine
// POST /api/costing              — create custom costing sheet
// POST /api/costing/generate     — auto-generate all tiers from itinerary
// GET  /api/costing              — list sheets for itinerary/booking
// GET  /api/costing/[id]         — single sheet with line items + rooms
// PATCH /api/costing/[id]        — update sheet
// POST /api/costing/[id]/rooms   — add/update room allocations
// POST /api/costing/[id]/lines   — add line item
// DELETE /api/costing/[id]/lines/[lineId] — remove line item
// POST /api/costing/[id]/select  — promote sheet to quote
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/client'
import {
  guard, ok, created, notFound, schemas,
  type RouteContext,
} from '@/lib/security/guard'

const lineItemSchema = z.object({
  category: z.enum(['accommodation', 'transport', 'meals', 'park_fees', 'guide', 'activity', 'other']),
  description: z.string().min(2).max(300),
  hotel_id: z.string().uuid().optional(),
  hotel_rate_id: z.string().uuid().optional(),
  unit_cost: z.number().min(0),
  quantity: z.number().min(0.01),
  unit: z.string().max(50).optional(),
  sort_order: z.number().int().default(0),
})

const roomSchema = z.object({
  hotel_id: z.string().uuid(),
  hotel_rate_id: z.string().uuid(),
  night_date: z.string().date(),
  room_type: z.enum(['single', 'double', 'triple']),
  quantity: z.number().int().min(1),
  pax_in_room: z.number().int().min(1),
})

// ── POST /api/costing — create sheet ─────────────────────────
export const POST = guard(
  { schema: schemas.costingSheet },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data, error } = await supabase
      .from('costing_sheets')
      .insert({
        ...(body as object),
        tenant_id: ctx.user.tenant_id,
        created_by: ctx.user.id,
      })
      .select()
      .single()
    if (error) throw new Error(error.message)
    return created(data)
  }
)

// ── GET /api/costing ──────────────────────────────────────────
export const GET = guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const url = ctx.req.nextUrl
  const itineraryId = url.searchParams.get('itinerary_id')
  const bookingId = url.searchParams.get('booking_id')

  let query = supabase
    .from('costing_sheets')
    .select(`
      *,
      line_items:costing_line_items(*, hotel:hotels(id, name, destination, category)),
      room_allocations(*, hotel:hotels(id, name), rate:hotel_rates(single_rate, double_rate, triple_rate, season, currency))
    `)
    .is('deleted_at', null)
    .order('total', { ascending: true }) // cheapest first

  if (itineraryId) query = query.eq('itinerary_id', itineraryId)
  if (bookingId) query = query.eq('booking_id', bookingId)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return ok(data)
})

// ── POST /api/costing/generate — auto-generate all tiers ─────
const generateSchema = z.object({
  itinerary_id: z.string().uuid(),
  booking_id: z.string().uuid().optional(),
  pax_adults: z.number().int().min(1),
  pax_children: z.number().int().min(0).default(0),
  travel_start: z.string().date(),
  travel_end: z.string().date(),
  currency: z.string().length(3).default('USD'),
  markup_pct: z.number().min(0).max(100).default(20),
  room_type: z.enum(['single', 'double', 'triple']).default('double'),
})

export const generateSheets = guard(
  { schema: generateSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const admin = createAdminSupabase()
    const params = body as typeof generateSchema._type

    // Get itinerary
    const { data: itinerary } = await supabase
      .from('itineraries')
      .select('id, title, structured_json, destinations, days_count')
      .eq('id', params.itinerary_id)
      .single()

    if (!itinerary) return notFound('Itinerary')

    const destinations: string[] = itinerary.destinations ?? []
    const travelStart = new Date(params.travel_start)
    const travelEnd = new Date(params.travel_end)
    const nights = Math.max(1, Math.ceil((travelEnd.getTime() - travelStart.getTime()) / (1000 * 60 * 60 * 24)))

    // Get all hotels per destination with applicable rates
    const hotelsByDest: Record<string, Array<{
      hotel: { id: string; name: string; category: number | null; destination: string }
      rate: { id: string; single_rate: number; double_rate: number; triple_rate: number; season: string; is_per_person: boolean; currency: string }
    }>> = {}

    for (const dest of destinations) {
      const { data: hotels } = await admin
        .from('hotels')
        .select(`
          id, name, category, destination,
          rates:hotel_rates(id, single_rate, double_rate, triple_rate, season, is_per_person, currency, valid_from, valid_to)
        `)
        .ilike('destination', `%${dest}%`)
        .is('deleted_at', null)

      if (!hotels) continue

      hotelsByDest[dest] = []
      for (const hotel of hotels) {
        const rates = (hotel as { rates: Array<{ valid_from: string; valid_to: string; id: string; single_rate: number; double_rate: number; triple_rate: number; season: string; is_per_person: boolean; currency: string }> }).rates ?? []
        const applicableRate = rates.find(r =>
          new Date(r.valid_from) <= travelStart && new Date(r.valid_to) >= travelStart
        )
        if (applicableRate) {
          hotelsByDest[dest].push({
            hotel: { id: hotel.id, name: hotel.name, category: (hotel as { category: number | null }).category, destination: hotel.destination },
            rate: applicableRate,
          })
        }
      }

      // Sort by rate (ascending)
      hotelsByDest[dest].sort((a, b) => {
        const rateKey = `${params.room_type}_rate` as 'single_rate' | 'double_rate' | 'triple_rate'
        return a.rate[rateKey] - b.rate[rateKey]
      })
    }

    // Build 3 tier sheets: budget (cheapest hotels), mid (median), luxury (most expensive)
    const tiers: Array<{ tier: 'budget' | 'mid_range' | 'luxury'; selector: (arr: typeof hotelsByDest[string]) => typeof hotelsByDest[string][0] | undefined }> = [
      { tier: 'budget', selector: arr => arr[0] },
      { tier: 'mid_range', selector: arr => arr[Math.floor(arr.length / 2)] },
      { tier: 'luxury', selector: arr => arr[arr.length - 1] },
    ]

    const createdSheets = []
    const nightsPerDest = Math.ceil(nights / Math.max(destinations.length, 1))

    for (const { tier, selector } of tiers) {
      // Build line items for this tier
      const lineItems: Array<{
        category: string; description: string; hotel_id?: string; hotel_rate_id?: string
        unit_cost: number; quantity: number; unit: string; sort_order: number; total: number
        tenant_id: string
      }> = []
      let accommodationTotal = 0

      for (const dest of destinations) {
        const options = hotelsByDest[dest] ?? []
        const selected = selector(options)
        if (!selected) continue

        const rateKey = `${params.room_type}_rate` as 'single_rate' | 'double_rate' | 'triple_rate'
        const ratePerRoom = selected.rate[rateKey]
        const roomsNeeded = Math.ceil(params.pax_adults / (params.room_type === 'single' ? 1 : params.room_type === 'double' ? 2 : 3))
        const nightsHere = nightsPerDest
        const accomTotal = ratePerRoom * roomsNeeded * nightsHere

        accommodationTotal += accomTotal
        lineItems.push({
          category: 'accommodation',
          description: `${selected.hotel.name} — ${params.room_type} room × ${roomsNeeded} × ${nightsHere} nights`,
          hotel_id: selected.hotel.id,
          hotel_rate_id: selected.rate.id,
          unit_cost: ratePerRoom,
          quantity: roomsNeeded * nightsHere,
          unit: 'room-night',
          sort_order: lineItems.length,
          total: accomTotal,
          tenant_id: ctx.user.tenant_id,
        })
      }

      // Standard cost estimates (configurable per company in future)
      const pax = params.pax_adults + params.pax_children
      const transportCost = 150 * nights // USD per day vehicle
      const mealsCost = 45 * pax * nights  // USD per person per day
      const parkFees = 80 * pax * Math.ceil(nights * 0.6) // most days in parks
      const guideFees = 80 * nights

      lineItems.push(
        { category: 'transport', description: `Safari vehicle — ${nights} days`, unit_cost: 150, quantity: nights, unit: 'day', sort_order: lineItems.length, total: transportCost, tenant_id: ctx.user.tenant_id },
        { category: 'meals', description: `Meals — ${pax} pax × ${nights} days`, unit_cost: 45, quantity: pax * nights, unit: 'person-day', sort_order: lineItems.length + 1, total: mealsCost, tenant_id: ctx.user.tenant_id },
        { category: 'park_fees', description: `Park/conservancy fees — ${pax} pax`, unit_cost: 80, quantity: pax * Math.ceil(nights * 0.6), unit: 'person-day', sort_order: lineItems.length + 2, total: parkFees, tenant_id: ctx.user.tenant_id },
        { category: 'guide', description: `Guide fees — ${nights} days`, unit_cost: 80, quantity: nights, unit: 'day', sort_order: lineItems.length + 3, total: guideFees, tenant_id: ctx.user.tenant_id },
      )

      const subtotal = lineItems.reduce((s, l) => s + l.total, 0)
      const markupAmount = subtotal * (params.markup_pct / 100)
      const total = subtotal + markupAmount
      const perPerson = total / Math.max(pax, 1)

      // Create sheet
      const { data: sheet, error: sheetErr } = await admin
        .from('costing_sheets')
        .insert({
          tenant_id: ctx.user.tenant_id,
          itinerary_id: params.itinerary_id,
          booking_id: params.booking_id,
          title: `${itinerary.title} — ${tier.replace('_', ' ').toUpperCase()}`,
          tier,
          pax_adults: params.pax_adults,
          pax_children: params.pax_children,
          subtotal,
          markup_pct: params.markup_pct,
          markup_amount: markupAmount,
          total,
          per_person: perPerson,
          currency: params.currency,
          created_by: ctx.user.id,
        })
        .select('id')
        .single()

      if (sheetErr || !sheet) continue

      // Insert line items
      await admin.from('costing_line_items').insert(
        lineItems.map(li => ({ ...li, costing_sheet_id: sheet.id }))
      )

      createdSheets.push({ id: sheet.id, tier, total, per_person: perPerson })
    }

    return ok({
      sheets: createdSheets.sort((a, b) => a.total - b.total),
      message: `Generated ${createdSheets.length} costing sheets (budget → luxury)`,
    })
  }
)
