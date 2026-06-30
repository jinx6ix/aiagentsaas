// ============================================================
// POST  /api/tasks          — create & assign task
// GET   /api/tasks          — list tasks for current user
// PATCH /api/tasks/[id]     — update status (assigned user)
// ============================================================
import { NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/client'
import { notificationService } from '@/lib/notifications/service'
import {
  guard, ok, created, notFound, forbidden, schemas,
  type RouteContext,
} from '@/lib/security/guard'

// ── POST /api/tasks ───────────────────────────────────────────
export const POST = guard(
  {
    allowedRoles: ['director', 'admin'],
    schema: schemas.task,
  },
  async (ctx: RouteContext, body) => {
    const supabase = await createServerSupabase()
    const taskBody = body as typeof schemas.task._type

    // Fetch assignee details for notification
    const { data: assignee, error: assigneeError } = await supabase
      .from('users')
      .select('id, full_name, email, whatsapp_number, role, status')
      .eq('id', taskBody.assigned_to)
      .eq('tenant_id', ctx.user.tenant_id)
      .single()

    if (assigneeError || !assignee) {
      return notFound('Assigned user')
    }

    if (assignee.status !== 'active') {
      return forbidden('Cannot assign task to inactive user')
    }

    // Fetch assigner (self)
    const { data: assigner } = await supabase
      .from('users')
      .select('id, full_name, email, whatsapp_number, role')
      .eq('id', ctx.user.id)
      .single()

    // Create task
    const { data: task, error } = await supabase
      .from('tasks')
      .insert({
        ...taskBody,
        tenant_id: ctx.user.tenant_id,
        created_by: ctx.user.id,
        status: 'pending',
      })
      .select(`
        *,
        assignee:users!tasks_assigned_to_fkey(id, full_name, email, role),
        assigner:users!tasks_assigned_by_fkey(id, full_name),
        client:clients(id, full_name)
      `)
      .single()

    if (error) throw new Error(error.message)

    // Fire notifications in background (non-blocking)
    if (assigner) {
      notificationService.taskAssigned({
        task: task as Parameters<typeof notificationService.taskAssigned>[0]['task'],
        assignee: assignee as Parameters<typeof notificationService.taskAssigned>[0]['assignee'],
        assigner: assigner as Parameters<typeof notificationService.taskAssigned>[0]['assigner'],
        tenantId: ctx.user.tenant_id,
      }).catch(console.error)

      // If admin assigned to user, CC director via in-app
      if (ctx.user.role === 'admin') {
        const { data: director } = await supabase
          .from('users')
          .select('id')
          .eq('tenant_id', ctx.user.tenant_id)
          .eq('role', 'director')
          .eq('status', 'active')
          .single()

        if (director) {
          const { createAdminSupabase } = await import('@/lib/supabase/client')
          const admin = createAdminSupabase()
          await admin.from('notifications').insert({
            tenant_id: ctx.user.tenant_id,
            recipient_id: director.id,
            sender_id: ctx.user.id,
            title: `Task assigned by ${assigner.full_name}`,
            body: `"${task.title}" was assigned to ${assignee.full_name}`,
            type: 'task_assigned_cc',
            data: { task_id: task.id },
          }).catch(console.error)
        }
      }
    }

    return created(task)
  }
)

// ── GET /api/tasks ────────────────────────────────────────────
export const GET = guard(
  {},
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const status = url.searchParams.get('status')
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const perPage = Math.min(100, Number(url.searchParams.get('per_page') ?? 20))
    const from = (page - 1) * perPage

    let query = supabase
      .from('tasks')
      .select(`
        *,
        assignee:users!tasks_assigned_to_fkey(id, full_name, email, role),
        assigner:users!tasks_assigned_by_fkey(id, full_name),
        client:clients(id, full_name, email, phone)
      `, { count: 'exact' })
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(from, from + perPage - 1)

    // Users see only their assigned tasks
    if (ctx.user.role === 'user') {
      query = query.eq('assigned_to', ctx.user.id)
    }

    if (status) query = query.eq('status', status)

    const { data, error, count } = await query
    if (error) throw new Error(error.message)

    return ok({ items: data, total: count, page, per_page: perPage })
  }
)
