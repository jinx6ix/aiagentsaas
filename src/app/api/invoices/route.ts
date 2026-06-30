// ============================================================
// POST /api/invoices          — create invoice + line items
// GET  /api/invoices          — list invoices
// GET  /api/invoices/[id]     — single invoice with items
// POST /api/invoices/[id]/pay — record payment (mpesa/stripe/cash)
// GET  /api/invoices/[id]/pdf — generate PDF (returns storage URL)
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/client'
import {
  guard, ok, created, notFound, forbidden, schemas,
  type RouteContext,
} from '@/lib/security/guard'

// ── POST /api/invoices ────────────────────────────────────────
export const POST = guard(
  { schema: schemas.invoice },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const invoiceBody = body as typeof schemas.invoice._type

    // Calculate totals
    const subtotal = invoiceBody.items.reduce((s, item) => s + item.quantity * item.unit_price, 0)
    const taxAmount = subtotal * (invoiceBody.tax_rate / 100)
    const total = subtotal + taxAmount - (invoiceBody.discount ?? 0)

    const { data: invoice, error } = await supabase
      .from('invoices')
      .insert({
        tenant_id: ctx.user.tenant_id,
        booking_id: invoiceBody.booking_id,
        client_id: invoiceBody.client_id,
        subtotal,
        tax_rate: invoiceBody.tax_rate,
        tax_amount: taxAmount,
        discount: invoiceBody.discount ?? 0,
        total,
        currency: invoiceBody.currency,
        due_date: invoiceBody.due_date,
        notes: invoiceBody.notes,
        created_by: ctx.user.id,
        status: 'pending',
      })
      .select()
      .single()

    if (error) throw new Error(error.message)

    // Insert line items
    const lineItems = invoiceBody.items.map(item => ({
      invoice_id: invoice.id,
      tenant_id: ctx.user.tenant_id,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      total: item.quantity * item.unit_price,
    }))

    const { error: itemsError } = await supabase
      .from('invoice_items')
      .insert(lineItems)

    if (itemsError) throw new Error(itemsError.message)

    const { data: full } = await supabase
      .from('invoices')
      .select('*, items:invoice_items(*), client:clients(id, full_name, email, phone), booking:bookings(id, reference)')
      .eq('id', invoice.id)
      .single()

    return created(full)
  }
)

// ── GET /api/invoices ─────────────────────────────────────────
export const GET = guard({}, async (ctx: RouteContext) => {
  const supabase = await createServerSupabase()
  const url = ctx.req.nextUrl
  const status = url.searchParams.get('status')
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
  const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 20))
  const from = (page - 1) * perPage

  let query = supabase
    .from('invoices')
    .select('*, client:clients(id, full_name), booking:bookings(id, reference)', { count: 'exact' })
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .range(from, from + perPage - 1)

  if (ctx.user.role === 'user') query = query.eq('created_by', ctx.user.id)
  if (status) query = query.eq('status', status)

  const { data, error, count } = await query
  if (error) throw new Error(error.message)
  return ok({ items: data, total: count, page, per_page: perPage })
})
