// ============================================================
// POST /api/tenants/register
// Creates: tenant record + director auth user + director user record
// Public route — no auth required
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createAdminSupabase } from '@/lib/supabase/client'
import { publicGuard, ok, created, conflict, err } from '@/lib/security/guard'
import { logger } from '@/lib/logging/logger'

const registerSchema = z.object({
  company_name: z.string().min(2).max(200),
  email: z.string().email(),
  phone: z.string().max(20).optional(),
  country: z.string().length(2).default('KE'),
  plan_type: z.enum(['per_seat', 'flat_rate', 'usage_based', 'freemium']).default('flat_rate'),
  plan_tier: z.enum(['starter', 'professional', 'agency']).default('starter'),
  director_name: z.string().min(2).max(200),
  director_email: z.string().email(),
  director_password: z.string().min(8).max(128),
  director_whatsapp: z.string().min(10).max(20),
})

export const POST = publicGuard(
  { schema: registerSchema, method: 'POST' },
  async (_req: NextRequest, body) => {
    const admin = createAdminSupabase()
    const data = body as typeof registerSchema._type

    // Generate slug from company name
    const slug = data.company_name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) + '-' + Math.random().toString(36).slice(2, 6)

    // Check slug uniqueness
    const { data: existing } = await admin
      .from('tenants')
      .select('id')
      .eq('slug', slug)
      .single()

    if (existing) {
      return conflict('A company with a similar name already exists. Please use a more specific name.')
    }

    // Check director email not already registered
    const { data: existingAuth } = await admin.auth.admin.listUsers()
    const emailTaken = existingAuth?.users?.some(u => u.email === data.director_email)
    if (emailTaken) {
      return conflict('An account with this email already exists.')
    }

    // 1. Create tenant
    const { data: tenant, error: tenantError } = await admin
      .from('tenants')
      .insert({
        name: data.company_name,
        slug,
        email: data.email,
        phone: data.phone ?? null,
        country: data.country,
        plan_type: data.plan_type,
        plan_tier: data.plan_tier,
        is_active: true,
        seats_used: 0,
        seats_pending: 0,
        seat_limit: data.plan_type === 'per_seat'
          ? (data.plan_tier === 'starter' ? 5 : data.plan_tier === 'professional' ? 20 : 100)
          : null,
      })
      .select()
      .single()

    if (tenantError || !tenant) {
      await logger.error('Tenant creation failed', new Error(tenantError?.message), {
        extra: { company_name: data.company_name },
      })
      return err('TENANT_CREATION_FAILED', 'Failed to create company account', 500)
    }

    // 2. Create Supabase auth user for director
    const { data: authUser, error: authError } = await admin.auth.admin.createUser({
      email: data.director_email,
      password: data.director_password,
      email_confirm: true, // auto-confirm for company creator
      user_metadata: {
        full_name: data.director_name,
        tenant_id: tenant.id,
        user_role: 'director',
      },
    })

    if (authError || !authUser?.user) {
      // Rollback tenant
      await admin.from('tenants').delete().eq('id', tenant.id)
      return err('AUTH_CREATION_FAILED', authError?.message ?? 'Failed to create user account', 500)
    }

    // 3. Create user record
    const { data: directorUser, error: userError } = await admin
      .from('users')
      .insert({
        tenant_id: tenant.id,
        auth_id: authUser.user.id,
        email: data.director_email,
        full_name: data.director_name,
        whatsapp_number: data.director_whatsapp,
        role: 'director',
        status: 'active',
        verified_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (userError || !directorUser) {
      await admin.from('tenants').delete().eq('id', tenant.id)
      await admin.auth.admin.deleteUser(authUser.user.id)
      return err('USER_CREATION_FAILED', 'Failed to create director profile', 500)
    }

    // 4. Update seat count
    await admin.from('tenants').update({ seats_used: 1 }).eq('id', tenant.id)

    await logger.info('New company registered', {
      tenant_id: tenant.id,
      tenant_name: data.company_name,
      user_id: directorUser.id,
      user_email: data.director_email,
    })

    return created({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        company_code: (tenant as { company_code: string }).company_code,
        plan_type: tenant.plan_type,
        plan_tier: tenant.plan_tier,
      },
      director: {
        id: directorUser.id,
        email: directorUser.email,
        full_name: directorUser.full_name,
      },
      message: `Welcome to SafariSaaS! Your company "${data.company_name}" has been set up.`,
    })
  }
)
