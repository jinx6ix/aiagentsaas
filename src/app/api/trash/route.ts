// ============================================================
// GET   /api/trash           — list soft-deleted records (24hr window)
// POST  /api/trash/restore   — restore a record
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/client'
import {
  guard, ok, notFound, forbidden, err,
  type RouteContext,
} from '@/lib/security/guard'

// Tables that support soft delete + restore
const RESTORABLE_TABLES = [
  'bookings', 'clients', 'itineraries', 'invoices',
  'costing_sheets', 'tasks', 'vehicles', 'guides',
] as const

type RestorableTable = typeof RESTORABLE_TABLES[number]

// ── GET /api/trash ────────────────────────────────────────────
export const GET = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const tableFilter = url.searchParams.get('table') as RestorableTable | null
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const tables = tableFilter ? [tableFilter] : [...RESTORABLE_TABLES]

    const results: Array<{
      table: string
      records: Array<{
        id: string
        deleted_at: string
        deleted_by: string | null
        expires_at: string
        minutes_remaining: number
        summary: string
        deleted_by_user?: { full_name: string; role: string }
      }>
    }> = []

    for (const table of tables) {
      if (!RESTORABLE_TABLES.includes(table as RestorableTable)) continue

      // Select common fields — each table has slightly different summary fields
      const selectFields: Record<RestorableTable, string> = {
        bookings: 'id, reference, deleted_at, deleted_by, created_by, status',
        clients: 'id, full_name, email, deleted_at, deleted_by, created_by',
        itineraries: 'id, title, deleted_at, deleted_by, created_by',
        invoices: 'id, reference, total, deleted_at, deleted_by, created_by',
        costing_sheets: 'id, title, total, deleted_at, deleted_by, created_by',
        tasks: 'id, title, deleted_at, deleted_by, created_by',
        vehicles: 'id, name, plate, deleted_at, deleted_by, created_by',
        guides: 'id, full_name, deleted_at, deleted_by, created_by',
      }

      const { data: deleted, error } = await (supabase as unknown as {
        from: (t: string) => {
          select: (f: string) => {
            gt: (k: string, v: string) => {
              not: (k: string, op: string, v: null) => {
                order: (k: string, opts: { ascending: boolean }) => Promise<{ data: Array<Record<string, unknown>>; error: unknown }>
              }
            }
          }
        }
      }).from(table)
        .select(selectFields[table as RestorableTable])
        .gt('deleted_at', cutoff) // Only show records deleted within last 24 hours
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false })

      if (error || !deleted?.length) continue

      // Admins only see records deleted by users (not by director)
      // Directors see everything
      const filtered = ctx.user.role === 'admin'
        ? deleted.filter(r => r.deleted_by !== ctx.user.id || r.created_by === ctx.user.id)
        : deleted

      if (!filtered.length) continue

      // Fetch who deleted each record
      const deleterIds = [...new Set(filtered.map(r => r.deleted_by).filter(Boolean))] as string[]
      let deleters: Record<string, { full_name: string; role: string }> = {}

      if (deleterIds.length) {
        const { data: users } = await supabase
          .from('users')
          .select('id, full_name, role')
          .in('id', deleterIds)
        users?.forEach(u => { deleters[u.id] = { full_name: u.full_name, role: u.role } })
      }

      results.push({
        table,
        records: filtered.map(r => {
          const deletedAt = new Date(r.deleted_at as string)
          const expiresAt = new Date(deletedAt.getTime() + 24 * 60 * 60 * 1000)
          const minutesRemaining = Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 60000))

          // Build human-readable summary
          const summary = (r.reference ?? r.full_name ?? r.title ?? r.name ?? r.id) as string

          return {
            id: r.id as string,
            deleted_at: r.deleted_at as string,
            deleted_by: r.deleted_by as string | null,
            expires_at: expiresAt.toISOString(),
            minutes_remaining: minutesRemaining,
            summary,
            deleted_by_user: r.deleted_by ? deleters[r.deleted_by as string] : undefined,
          }
        }),
      })
    }

    return ok({
      trash: results,
      total_records: results.reduce((s, t) => s + t.records.length, 0),
    })
  }
)

// ── POST /api/trash/restore ───────────────────────────────────
const restoreSchema = z.object({
  table: z.enum(RESTORABLE_TABLES),
  record_id: z.string().uuid(),
})

export const restore = guard(
  { allowedRoles: ['director', 'admin'], schema: restoreSchema },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const admin = createAdminSupabase()
    const data = body as typeof restoreSchema._type

    if (!RESTORABLE_TABLES.includes(data.table)) {
      return err('INVALID_TABLE', 'Cannot restore records from this table', 400)
    }

    // Check record exists and is within 24hr window
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    const { data: record, error: fetchError } = await (supabase as unknown as {
      from: (t: string) => {
        select: (f: string) => {
          eq: (k: string, v: string) => {
            gt: (k: string, v: string) => {
              not: (k: string, op: string, v: null) => {
                single: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>
              }
            }
          }
        }
      }
    }).from(data.table)
      .select('id, deleted_at, deleted_by, created_by')
      .eq('id', data.record_id)
      .gt('deleted_at', cutoff)
      .not('deleted_at', 'is', null)
      .single()

    if (fetchError || !record) {
      return notFound('Record in trash (it may have been permanently deleted)')
    }

    // Permission: admin can only restore records deleted by users (not by director)
    // Director can restore anything
    if (ctx.user.role === 'admin' && record.deleted_by) {
      const { data: deleter } = await supabase
        .from('users')
        .select('role')
        .eq('id', record.deleted_by as string)
        .single()

      if (deleter?.role === 'director') {
        return forbidden('Cannot restore a record that was deleted by a director')
      }
    }

    // Restore: clear deleted_at and deleted_by
    const { error: restoreError } = await (admin as unknown as {
      from: (t: string) => {
        update: (data: Record<string, null | string>) => {
          eq: (k: string, v: string) => Promise<{ error: unknown }>
        }
      }
    }).from(data.table)
      .update({
        deleted_at: null,
        deleted_by: null,
        updated_by: ctx.user.id,
      })
      .eq('id', data.record_id)

    if (restoreError) throw new Error((restoreError as Error).message ?? 'Restore failed')

    // Write audit log entry for restore
    await admin.from('audit_logs').insert({
      tenant_id: ctx.user.tenant_id,
      user_id: ctx.user.id,
      user_role: ctx.user.role,
      user_email: ctx.user.email,
      action: 'restore',
      table_name: data.table,
      record_id: data.record_id,
      new_data: { restored_by: ctx.user.id, restored_at: new Date().toISOString() },
      created_at: new Date().toISOString(),
    })

    return ok({
      message: `Record successfully restored from trash.`,
      record_id: data.record_id,
      table: data.table,
    })
  }
)
