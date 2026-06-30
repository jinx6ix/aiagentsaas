// ============================================================
// /api/tasks/[id]
// PATCH — update status (assigned user can accept/complete)
// DELETE — soft delete (creator or director only)
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import {
  guard, ok, notFound, forbidden, err,
  type RouteContext,
} from '@/lib/security/guard'

type Params = { params: Promise<{ id: string }> }

const updateSchema = z.object({
  status: z.enum(['accepted', 'in_progress', 'completed', 'cancelled']).optional(),
  notes: z.string().max(2000).optional(),
  due_at: z.string().datetime().optional(),
})

// ── GET /api/tasks/[id] ───────────────────────────────────────
export const GET = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data, error } = await supabase
      .from('tasks')
      .select(`
        *,
        assignee:users!tasks_assigned_to_fkey(id, full_name, email, role, whatsapp_number),
        assigner:users!tasks_assigned_by_fkey(id, full_name, role),
        client:clients(id, full_name, email, phone, whatsapp),
        booking:bookings(id, reference, status, travel_start, travel_end)
      `)
      .eq('id', id)
      .is('deleted_at', null)
      .single()

    if (error || !data) return notFound('Task')

    // Users can only see tasks assigned to them or created by them
    if (
      ctx.user.role === 'user' &&
      data.assigned_to !== ctx.user.id &&
      data.created_by !== ctx.user.id
    ) {
      return forbidden()
    }

    return ok(data)
  })(req)
}

// ── PATCH /api/tasks/[id] ─────────────────────────────────────
export const PATCH = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard(
    { schema: updateSchema },
    async (ctx: RouteContext, body) => {
      const supabase = await createServerSupabase()
      const updates = body as typeof updateSchema._type

      const { data: task } = await supabase
        .from('tasks')
        .select('id, assigned_to, created_by, status, title')
        .eq('id', id)
        .is('deleted_at', null)
        .single()

      if (!task) return notFound('Task')

      // Permission matrix:
      // - assigned user can: accept, in_progress, completed
      // - creator/admin/director can: cancelled, reassign, edit notes
      const isAssignee = task.assigned_to === ctx.user.id
      const isCreator = task.created_by === ctx.user.id
      const isManager = ['director', 'admin'].includes(ctx.user.role)

      if (!isAssignee && !isCreator && !isManager) {
        return forbidden('You cannot update this task')
      }

      // Assignee cannot cancel — only creator/manager can
      if (updates.status === 'cancelled' && !isCreator && !isManager) {
        return forbidden('Only the task creator or a manager can cancel a task')
      }

      const updateData: Record<string, unknown> = {
        ...updates,
        updated_by: ctx.user.id,
      }

      // Stamp accepted_at / completed_at / handover_at
      if (updates.status === 'accepted' && !task.status.includes('accepted')) {
        updateData.accepted_at = new Date().toISOString()
      }
      if (updates.status === 'completed') {
        updateData.completed_at = new Date().toISOString()
      }

      const { data, error } = await supabase
        .from('tasks')
        .update(updateData)
        .eq('id', id)
        .select()
        .single()

      if (error) throw new Error(error.message)

      // Notify assigner when task accepted or completed
      if (['accepted', 'completed'].includes(updates.status ?? '')) {
        const { createAdminSupabase } = await import('@/lib/supabase/client')
        const admin = createAdminSupabase()

        const { data: assigner } = await admin
          .from('users')
          .select('id, email, whatsapp_number')
          .eq('id', task.created_by)
          .single()

        if (assigner) {
          await admin.from('notifications').insert({
            tenant_id: ctx.user.tenant_id,
            recipient_id: task.created_by,
            sender_id: ctx.user.id,
            title: `Task ${updates.status}: ${task.title}`,
            body: `${ctx.user.email} ${updates.status} the task "${task.title}"`,
            type: `task_${updates.status}`,
            data: { task_id: id },
          }).catch(console.error)
        }
      }

      return ok(data)
    }
  )(req)
}

// ── DELETE /api/tasks/[id] — soft delete ──────────────────────
export const DELETE = async (req: NextRequest, { params }: Params) => {
  const { id } = await params
  return guard({}, async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()

    const { data: task } = await supabase
      .from('tasks')
      .select('id, created_by')
      .eq('id', id)
      .is('deleted_at', null)
      .single()

    if (!task) return notFound('Task')

    if (ctx.user.role !== 'director' && task.created_by !== ctx.user.id) {
      return forbidden('You can only delete tasks you created')
    }

    await supabase.from('tasks').update({
      deleted_at: new Date().toISOString(),
      deleted_by: ctx.user.id,
    }).eq('id', id)

    return ok({ message: 'Task deleted. Permanently removed in 24 hours.' })
  })(req)
}
