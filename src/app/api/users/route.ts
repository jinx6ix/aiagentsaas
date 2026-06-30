// ============================================================
// POST /api/users/invite       — director/admin invites user
// POST /api/users/register     — user self-registers with company code
// POST /api/users/verify       — approve or reject pending user
// GET  /api/users              — list company users
// PATCH /api/users/[id]        — update user (role, status)
// POST /api/users/[id]/deactivate — free seat without deleting data
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/client'
import { notificationService } from '@/lib/notifications/service'
import {
  guard, publicGuard, ok, created, notFound, forbidden, conflict, err, schemas,
  type RouteContext,
} from '@/lib/security/guard'

// ── POST /api/users/invite ────────────────────────────────────
export const inviteUser = guard(
  {
    allowedRoles: ['director', 'admin'],
    schema: schemas.userInvite,
  },
  async (ctx: RouteContext, body) => {
    const admin = createAdminSupabase()
    const supabase = await createServerSupabase()
    const data = body as typeof schemas.userInvite._type

    // Check seat limit for per_seat plans
    const { data: tenant } = await supabase
      .from('tenants')
      .select('plan_type, seat_limit, seats_used, seats_pending, name')
      .eq('id', ctx.user.tenant_id)
      .single()

    if (!tenant) return notFound('Tenant')

    if (
      tenant.plan_type === 'per_seat' &&
      tenant.seat_limit !== null &&
      tenant.seats_used + tenant.seats_pending >= tenant.seat_limit
    ) {
      return conflict(
        `Seat limit reached (${tenant.seat_limit}). Upgrade your plan to add more users.`
      )
    }

    // Check if email already exists in tenant
    const { data: existing } = await supabase
      .from('users')
      .select('id, status')
      .eq('tenant_id', ctx.user.tenant_id)
      .eq('email', data.email)
      .single()

    if (existing) {
      return conflict('A user with this email already exists in your company')
    }

    // Create Supabase auth user and send invite email
    const { data: authUser, error: authError } = await admin.auth.admin.inviteUserByEmail(
      data.email,
      {
        data: {
          full_name: data.full_name,
          tenant_id: ctx.user.tenant_id,
          user_role: data.role,
        },
        redirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/accept-invite`,
      }
    )

    if (authError) throw new Error(authError.message)

    // Create user record
    const { data: user, error: userError } = await admin
      .from('users')
      .insert({
        tenant_id: ctx.user.tenant_id,
        auth_id: authUser.user.id,
        email: data.email,
        full_name: data.full_name,
        role: data.role,
        whatsapp_number: data.whatsapp_number,
        status: 'active',        // invited by director/admin = auto-approved
        invited_by: ctx.user.id,
        verified_by: ctx.user.id,
        verified_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (userError) throw new Error(userError.message)

    // Increment seats_pending
    await admin
      .from('tenants')
      .update({ seats_pending: (tenant.seats_pending ?? 0) + 1 })
      .eq('id', ctx.user.tenant_id)

    return created({
      user,
      message: `Invite sent to ${data.email}. They will receive an email to set their password.`,
    })
  }
)

// ── POST /api/users/register — self-registration ──────────────
const registerSchema = z.object({
  company_code: z.string().min(6).max(12),
  email: z.string().email(),
  full_name: z.string().min(2).max(200),
  whatsapp_number: z.string().min(10).max(20),
  password: z.string().min(8).max(128),
  role_requested: z.enum(['admin', 'user']).default('user'),
})

export const registerUser = publicGuard(
  { schema: registerSchema, method: 'POST' },
  async (req: NextRequest, body) => {
    const admin = createAdminSupabase()
    const data = body as typeof registerSchema._type

    // Find tenant by company code
    const { data: tenant, error: tenantError } = await admin
      .from('tenants')
      .select('id, name, is_active, is_suspended, plan_type, seat_limit, seats_used')
      .eq('company_code', data.company_code)
      .single()

    if (tenantError || !tenant) {
      return err('INVALID_CODE', 'Invalid company code', 404)
    }

    if (!tenant.is_active || tenant.is_suspended) {
      return err('COMPANY_INACTIVE', 'This company account is not active', 403)
    }

    // Check seat limit (count pending users too for per_seat)
    if (tenant.plan_type === 'per_seat' && tenant.seat_limit !== null) {
      const { count } = await admin
        .from('users')
        .select('id', { count: 'exact' })
        .eq('tenant_id', tenant.id)
        .in('status', ['active', 'pending'])

      if ((count ?? 0) >= tenant.seat_limit) {
        return err('SEAT_LIMIT', 'This company has reached its user limit', 403)
      }
    }

    // Check duplicate email
    const { data: existing } = await admin
      .from('users')
      .select('id')
      .eq('tenant_id', tenant.id)
      .eq('email', data.email)
      .single()

    if (existing) {
      return conflict('An account with this email already exists')
    }

    // Create auth user
    const { data: authUser, error: authError } = await admin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: false,
      user_metadata: {
        full_name: data.full_name,
        tenant_id: tenant.id,
      },
    })

    if (authError) throw new Error(authError.message)

    // Create user record as PENDING — must be approved
    const { data: user, error: userError } = await admin
      .from('users')
      .insert({
        tenant_id: tenant.id,
        auth_id: authUser.user.id,
        email: data.email,
        full_name: data.full_name,
        role: data.role_requested,
        whatsapp_number: data.whatsapp_number,
        status: 'pending',       // must be verified by admin/director
      })
      .select('id, full_name, email, status')
      .single()

    if (userError) throw new Error(userError.message)

    // Notify all admins and director of pending verification
    const { data: managers } = await admin
      .from('users')
      .select('id, full_name, email, whatsapp_number')
      .eq('tenant_id', tenant.id)
      .in('role', ['director', 'admin'])
      .eq('status', 'active')

    if (managers) {
      for (const manager of managers) {
        await admin.from('notifications').insert({
          tenant_id: tenant.id,
          recipient_id: manager.id,
          title: 'New user registration pending',
          body: `${data.full_name} (${data.email}) has requested to join ${tenant.name}. Please verify their account.`,
          type: 'user_pending_verification',
          data: { pending_user_id: user!.id },
        }).catch(console.error)
      }
    }

    return created({
      message: 'Registration successful. Your account is pending verification by your company admin.',
      user_id: user!.id,
    })
  }
)

// ── POST /api/users/verify — approve or reject ────────────────
export const verifyUser = guard(
  {
    allowedRoles: ['director', 'admin'],
    schema: schemas.userVerify,
  },
  async (ctx: RouteContext, body) => {
    const admin = createAdminSupabase()
    const data = body as typeof schemas.userVerify._type

    const { data: user } = await admin
      .from('users')
      .select('id, email, full_name, status, tenant_id, whatsapp_number')
      .eq('id', data.user_id)
      .eq('tenant_id', ctx.user.tenant_id)
      .single()

    if (!user) return notFound('User')
    if (user.status !== 'pending') {
      return err('ALREADY_PROCESSED', 'User has already been verified', 400)
    }

    const { data: tenant } = await admin
      .from('tenants')
      .select('name, plan_type, seat_limit, seats_used')
      .eq('id', ctx.user.tenant_id)
      .single()

    if (data.action === 'approve') {
      // Seat check again at approval time
      if (
        tenant?.plan_type === 'per_seat' &&
        tenant.seat_limit !== null &&
        tenant.seats_used >= tenant.seat_limit
      ) {
        return conflict('Seat limit reached. Upgrade plan before approving new users.')
      }

      await admin
        .from('users')
        .update({
          status: 'active',
          role: data.role ?? user.role ?? 'user',
          verified_by: ctx.user.id,
          verified_at: new Date().toISOString(),
        })
        .eq('id', data.user_id)

      // Notify user
      notificationService.accountApproved({
        user: user as Parameters<typeof notificationService.accountApproved>[0]['user'],
        companyName: tenant?.name ?? 'your company',
        tenantId: ctx.user.tenant_id,
      }).catch(console.error)

      return ok({ message: `${user.full_name}'s account has been approved.` })
    } else {
      await admin
        .from('users')
        .update({
          status: 'deactivated',
          rejection_reason: data.rejection_reason ?? 'Access not granted',
          verified_by: ctx.user.id,
          verified_at: new Date().toISOString(),
        })
        .eq('id', data.user_id)

      // Notify user of rejection
      await admin.from('notifications').insert({
        tenant_id: ctx.user.tenant_id,
        recipient_id: user.id,
        title: 'Account request not approved',
        body: `Your account request was not approved. ${data.rejection_reason ?? ''}`,
        type: 'account_rejected',
        data: {},
      }).catch(console.error)

      return ok({ message: `${user.full_name}'s account request has been rejected.` })
    }
  }
)

// ── GET /api/users ────────────────────────────────────────────
export const GET = guard(
  { allowedRoles: ['director', 'admin'] },
  async (ctx: RouteContext) => {
    const supabase = await createServerSupabase()
    const url = ctx.req.nextUrl
    const status = url.searchParams.get('status')
    const role = url.searchParams.get('role')
    const search = url.searchParams.get('search')

    let query = supabase
      .from('users')
      .select('id, full_name, email, role, status, whatsapp_number, last_seen_at, created_at, invited_by, verified_by, verified_at')
      .order('created_at', { ascending: false })

    if (status) query = query.eq('status', status)
    if (role) query = query.eq('role', role)
    if (search) query = query.ilike('full_name', `%${search}%`)

    const { data, error } = await query
    if (error) throw new Error(error.message)

    return ok(data)
  }
)
