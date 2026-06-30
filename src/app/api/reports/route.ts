// ============================================================
// GET  /api/reports/revenue      — revenue breakdown
// GET  /api/reports/bookings     — booking trends
// GET  /api/reports/clients      — CRM analytics
// GET  /api/reports/staff        — staff performance
// POST /api/reports/ask          — AI natural language query
// GET  /api/reports/export       — CSV export of any module
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import { reportAgent } from '@/lib/ai/agents'
import {
  guard, ok, type RouteContext,
} from '@/lib/security/guard'

// ── GET /api/reports/revenue ──────────────────────────────────
export const getRevenue = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const from = url.searchParams.get('from') ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    const to = url.searchParams.get('to') ?? new Date().toISOString().split('T')[0]

    const [invoicesRes, paymentsRes, bookingsRes] = await Promise.all([
      supabase.from('invoices')
        .select('total, status, currency, created_at')
        .is('deleted_at', null)
        .gte('created_at', from)
        .lte('created_at', to + 'T23:59:59Z'),
      supabase.from('payments')
        .select('amount, currency, method, status, paid_at')
        .gte('created_at', from)
        .lte('created_at', to + 'T23:59:59Z'),
      supabase.from('bookings')
        .select('total_cost, currency, status, created_at')
        .is('deleted_at', null)
        .gte('created_at', from)
        .lte('created_at', to + 'T23:59:59Z'),
    ])

    const invoices = invoicesRes.data ?? []
    const payments = paymentsRes.data ?? []
    const bookings = bookingsRes.data ?? []

    const totalInvoiced = invoices.reduce((s, i) => s + (i.total ?? 0), 0)
    const totalPaid = payments.filter(p => p.status === 'paid').reduce((s, p) => s + (p.amount ?? 0), 0)
    const totalOutstanding = totalInvoiced - totalPaid
    const totalBookingValue = bookings.reduce((s, b) => s + (b.total_cost ?? 0), 0)

    // Revenue by day
    const byDay: Record<string, number> = {}
    payments.filter(p => p.status === 'paid' && p.paid_at).forEach(p => {
      const day = p.paid_at!.split('T')[0]
      byDay[day] = (byDay[day] ?? 0) + (p.amount ?? 0)
    })

    // Revenue by payment method
    const byMethod: Record<string, number> = {}
    payments.filter(p => p.status === 'paid').forEach(p => {
      byMethod[p.method] = (byMethod[p.method] ?? 0) + (p.amount ?? 0)
    })

    // Invoice status breakdown
    const invoicesByStatus: Record<string, number> = {}
    invoices.forEach(i => {
      invoicesByStatus[i.status] = (invoicesByStatus[i.status] ?? 0) + 1
    })

    return ok({
      period: { from, to },
      summary: {
        total_invoiced: totalInvoiced,
        total_paid: totalPaid,
        total_outstanding: totalOutstanding,
        total_booking_value: totalBookingValue,
        payment_rate: totalInvoiced > 0 ? Math.round((totalPaid / totalInvoiced) * 100) : 0,
      },
      by_day: Object.entries(byDay).map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date)),
      by_method: Object.entries(byMethod).map(([method, amount]) => ({ method, amount })),
      invoices_by_status: Object.entries(invoicesByStatus).map(([status, count]) => ({ status, count })),
    })
  }
)

// ── GET /api/reports/bookings ─────────────────────────────────
export const getBookingStats = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const from = url.searchParams.get('from') ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    const to = url.searchParams.get('to') ?? new Date().toISOString().split('T')[0]

    const { data: bookings } = await supabase
      .from('bookings')
      .select('id, status, travel_start, pax_adults, pax_children, total_cost, created_at, assigned_to')
      .is('deleted_at', null)
      .gte('created_at', from)
      .lte('created_at', to + 'T23:59:59Z')

    if (!bookings) return ok({ bookings: [], stats: {} })

    const byStatus: Record<string, number> = {}
    const byMonth: Record<string, number> = {}
    let totalPax = 0

    bookings.forEach(b => {
      byStatus[b.status] = (byStatus[b.status] ?? 0) + 1
      const month = (b.travel_start ?? b.created_at).slice(0, 7)
      byMonth[month] = (byMonth[month] ?? 0) + 1
      totalPax += (b.pax_adults ?? 0) + (b.pax_children ?? 0)
    })

    // Conversion rate: enquiry → confirmed
    const enquiries = byStatus['enquiry'] ?? 0
    const confirmed = (byStatus['confirmed'] ?? 0) + (byStatus['completed'] ?? 0)
    const conversionRate = enquiries + confirmed > 0
      ? Math.round((confirmed / (enquiries + confirmed)) * 100)
      : 0

    return ok({
      period: { from, to },
      total: bookings.length,
      total_pax: totalPax,
      avg_pax: bookings.length > 0 ? Math.round(totalPax / bookings.length) : 0,
      conversion_rate: conversionRate,
      by_status: Object.entries(byStatus).map(([status, count]) => ({ status, count })),
      by_month: Object.entries(byMonth)
        .map(([month, count]) => ({ month, count }))
        .sort((a, b) => a.month.localeCompare(b.month)),
    })
  }
)

// ── GET /api/reports/clients ──────────────────────────────────
export const getClientStats = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data: clients } = await supabase
      .from('clients')
      .select('id, lead_score, source, created_at, assigned_to')
      .is('deleted_at', null)

    if (!clients) return ok({ clients: [], stats: {} })

    const bySource: Record<string, number> = {}
    const scoreRanges = { cold: 0, warm: 0, hot: 0 }

    clients.forEach(c => {
      if (c.source) bySource[c.source] = (bySource[c.source] ?? 0) + 1
      if ((c.lead_score ?? 0) >= 70) scoreRanges.hot++
      else if ((c.lead_score ?? 0) >= 40) scoreRanges.warm++
      else scoreRanges.cold++
    })

    const avgScore = clients.length > 0
      ? Math.round(clients.reduce((s, c) => s + (c.lead_score ?? 0), 0) / clients.length)
      : 0

    return ok({
      total: clients.length,
      avg_lead_score: avgScore,
      by_temperature: scoreRanges,
      by_source: Object.entries(bySource).map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
      new_this_month: clients.filter(c => c.created_at >= new Date(new Date().setDate(1)).toISOString()).length,
    })
  }
)

// ── GET /api/reports/staff ────────────────────────────────────
export const getStaffPerformance = guard(
  { allowedRoles: ['director'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const from = url.searchParams.get('from') ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()

    // All staff
    const { data: staff } = await supabase
      .from('users')
      .select('id, full_name, role, email, last_seen_at')
      .in('role', ['admin', 'user'])
      .eq('status', 'active')

    if (!staff?.length) return ok([])

    // For each staff member get their activity counts
    const results = await Promise.all(staff.map(async s => {
      const [bookings, tasks, clients, actions] = await Promise.all([
        supabase.from('bookings').select('id', { count: 'exact', head: true })
          .eq('created_by', s.id).gte('created_at', from),
        supabase.from('tasks').select('id', { count: 'exact', head: true })
          .eq('assigned_to', s.id).eq('status', 'completed').gte('completed_at', from),
        supabase.from('clients').select('id', { count: 'exact', head: true })
          .eq('created_by', s.id).gte('created_at', from),
        supabase.from('audit_logs').select('id', { count: 'exact', head: true })
          .eq('user_id', s.id).gte('created_at', from),
      ])

      return {
        user_id: s.id,
        full_name: s.full_name,
        role: s.role,
        email: s.email,
        last_seen_at: s.last_seen_at,
        bookings_created: bookings.count ?? 0,
        tasks_completed: tasks.count ?? 0,
        clients_added: clients.count ?? 0,
        total_actions: actions.count ?? 0,
      }
    }))

    return ok(results.sort((a, b) => b.total_actions - a.total_actions))
  }
)

// ── POST /api/reports/ask — AI natural language ───────────────
export const askReport = guard(
  { allowedRoles: ['director', 'admin'], schema: z.object({ question: z.string().min(5).max(500) }) },
  async (ctx: RouteContext, body) => {
    const { question } = body as { question: string }
    const answer = await reportAgent(question, ctx.user.tenant_id)
    return ok(answer)
  }
)

// ── GET /api/reports/export — CSV export ──────────────────────
export const exportCSV = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const module = url.searchParams.get('module') ?? 'bookings'
    const from = url.searchParams.get('from')
    const to = url.searchParams.get('to')

    let data: unknown[] = []
    let headers: string[] = []

    if (module === 'bookings') {
      let q = supabase.from('bookings')
        .select('reference, status, pax_adults, pax_children, total_cost, currency, travel_start, travel_end, created_at')
        .is('deleted_at', null).order('created_at', { ascending: false }).limit(5000)
      if (from) q = q.gte('created_at', from)
      if (to) q = q.lte('created_at', to + 'T23:59:59Z')
      const res = await q
      data = res.data ?? []
      headers = ['reference', 'status', 'pax_adults', 'pax_children', 'total_cost', 'currency', 'travel_start', 'travel_end', 'created_at']
    } else if (module === 'clients') {
      const { data: clients } = await supabase.from('clients')
        .select('full_name, email, phone, nationality, lead_score, source, created_at')
        .is('deleted_at', null).order('created_at', { ascending: false }).limit(5000)
      data = clients ?? []
      headers = ['full_name', 'email', 'phone', 'nationality', 'lead_score', 'source', 'created_at']
    } else if (module === 'invoices') {
      const { data: invoices } = await supabase.from('invoices')
        .select('reference, status, subtotal, tax_amount, discount, total, currency, due_date, created_at')
        .is('deleted_at', null).order('created_at', { ascending: false }).limit(5000)
      data = invoices ?? []
      headers = ['reference', 'status', 'subtotal', 'tax_amount', 'discount', 'total', 'currency', 'due_date', 'created_at']
    }

    // Build CSV
    const rows = data as Record<string, unknown>[]
    const csv = [
      headers.join(','),
      ...rows.map(row => headers.map(h => {
        const val = row[h] ?? ''
        return typeof val === 'string' && val.includes(',') ? `"${val}"` : val
      }).join(',')),
    ].join('\n')

    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="${module}-export-${new Date().toISOString().split('T')[0]}.csv"`,
      },
    })
  }
)

// Need z imported for askReport schema
import { z } from 'zod'
