// ============================================================
// POST /api/itineraries/pdf      — upload + ingest PDF
// POST /api/itineraries/url      — scrape from URL
// GET  /api/itineraries          — list itineraries
// GET  /api/itineraries/[id]     — single itinerary
// PATCH /api/itineraries/[id]    — update / confirm
// POST /api/webhook/itinerary    — embed widget webhook (public)
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import { ingestFromPDF, ingestFromURL, ingestFromEmbed } from '@/lib/itinerary/ingestion'
import {
  guard, publicGuard, ok, created, notFound, err,
  type RouteContext,
} from '@/lib/security/guard'

// ── POST /api/itineraries/pdf ─────────────────────────────────
const pdfSchema = z.object({
  pdf_base64: z.string().min(100),
  filename: z.string().optional(),
})

export const ingestPDF = guard(
  { schema: pdfSchema, method: 'POST' },
  async (ctx: RouteContext, body) => {
    const { pdf_base64 } = body as typeof pdfSchema._type
    const result = await ingestFromPDF(pdf_base64, ctx.user.tenant_id, ctx.user.id)
    return created({
      itinerary_id: result.itinerary_id,
      structured: result.structured,
      message: 'Itinerary extracted. Please review and confirm before saving.',
    })
  }
)

// ── POST /api/itineraries/url ─────────────────────────────────
const urlSchema = z.object({
  url: z.string().url(),
})

export const ingestURL = guard(
  { schema: urlSchema, method: 'POST' },
  async (ctx: RouteContext, body) => {
    const { url } = body as typeof urlSchema._type
    const result = await ingestFromURL(url, ctx.user.tenant_id, ctx.user.id)
    return created({
      itinerary_id: result.itinerary_id,
      structured: result.structured,
      message: 'Itinerary scraped and structured. Review before confirming.',
    })
  }
)

// ── GET /api/itineraries ──────────────────────────────────────
export const GET = guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const url = ctx.req.nextUrl
  const status = url.searchParams.get('status')
  const source = url.searchParams.get('source')
  const search = url.searchParams.get('search')
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
  const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 20))
  const from = (page - 1) * perPage

  let query = supabase
    .from('itineraries')
    .select('id, title, source, status, days_count, destinations, created_at, created_by, synced_at', { count: 'exact' })
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .range(from, from + perPage - 1)

  if (status) query = query.eq('status', status)
  if (source) query = query.eq('source', source)
  if (search) query = query.ilike('title', `%${search}%`)

  const { data, error, count } = await query
  if (error) throw new Error(error.message)
  return ok({ items: data, total: count, page, per_page: perPage })
})

// ── GET /api/itineraries/[id] ─────────────────────────────────
export const getItinerary = (id: string) => guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('itineraries')
    .select(`
      *,
      creator:users!itineraries_created_by_fkey(id, full_name),
      costing_sheets(id, title, tier, total, per_person, currency, is_selected),
      flyer_renders(id, format, status, storage_url, rendered_at)
    `)
    .eq('id', id)
    .is('deleted_at', null)
    .single()
  if (error || !data) return notFound('Itinerary')
  return ok(data)
})

// ── PATCH /api/itineraries/[id] — confirm/update ──────────────
const updateSchema = z.object({
  title: z.string().min(2).max(300).optional(),
  status: z.enum(['draft', 'confirmed', 'archived']).optional(),
  structured_json: z.record(z.unknown()).optional(),
  highlights: z.array(z.string()).optional(),
  inclusions: z.array(z.string()).optional(),
  exclusions: z.array(z.string()).optional(),
})

export const updateItinerary = (id: string) => guard(
  { schema: updateSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const { data: existing } = await supabase
      .from('itineraries').select('id, created_by').eq('id', id).is('deleted_at', null).single()
    if (!existing) return notFound('Itinerary')

    const { data, error } = await supabase
      .from('itineraries')
      .update({ ...(body as object), updated_by: ctx.user.id })
      .eq('id', id)
      .select()
      .single()
    if (error) throw new Error(error.message)
    return ok(data)
  }
)

// ── POST /api/webhook/itinerary — embed widget (public) ───────
const embedSchema = z.object({
  api_key: z.string().min(8),
  tenant_id: z.string().uuid(),
  source_url: z.string().url(),
  content: z.string().min(50),
})

export const embedWebhook = publicGuard(
  { schema: embedSchema, method: 'POST' },
  async (req: NextRequest, body) => {
    const { api_key, tenant_id, source_url, content } = body as typeof embedSchema._type

    // Validate API key — in production this would be a hashed key stored in tenants
    const expectedKey = process.env[`EMBED_KEY_${tenant_id.replace(/-/g, '_').toUpperCase()}`]
      ?? process.env.EMBED_DEFAULT_KEY
    if (!expectedKey || api_key !== expectedKey) {
      return err('INVALID_API_KEY', 'Invalid embed API key', 401)
    }

    try {
      const result = await ingestFromEmbed(content, source_url, tenant_id, api_key)
      return ok({
        itinerary_id: result.itinerary_id,
        was_duplicate: result.was_duplicate,
        message: result.was_duplicate ? 'No changes detected' : 'Itinerary updated',
      })
    } catch (e) {
      return err('INGESTION_FAILED', (e as Error).message, 500)
    }
  }
)
