// ============================================================
// SafariSaaS — API Route Guard
// Wraps every API handler with:
//   - Auth validation (JWT + session)
//   - Tenant isolation check
//   - Role-based access control
//   - Request timing
//   - Zod input validation
//   - Auto error logging to error_logs + WhatsApp
//   - Structured JSON responses
// ============================================================
import { NextRequest, NextResponse } from 'next/server'
import { z, ZodSchema } from 'zod'
import { createServerSupabase } from '@/lib/supabase/client'
import { logger } from '@/lib/logging/logger'
import type { UserRole, ApiResponse, JWTPayload } from '@/types'

export interface RouteContext {
  user: {
    id: string
    email: string
    role: UserRole
    tenant_id: string
    tenant_name: string
    plan_tier: string
    plan_type: string
  }
  req: NextRequest
  ip: string
  startedAt: number
}

interface GuardOptions {
  allowedRoles?: UserRole[]       // if omitted, all authenticated roles allowed
  schema?: ZodSchema              // Zod schema to validate request body
  method?: string | string[]      // restrict HTTP methods
}

type Handler<TBody = unknown> = (
  ctx: RouteContext,
  body: TBody
) => Promise<NextResponse | Response>

// ── Standard JSON responses ───────────────────────────────────
export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ success: true, data } satisfies ApiResponse<T>, { status })
}

export function created<T>(data: T): NextResponse {
  return ok(data, 201)
}

export function err(code: string, message: string, status = 400): NextResponse {
  return NextResponse.json(
    { success: false, error: { code, message } } satisfies ApiResponse,
    { status }
  )
}

export function unauthorized(message = 'Authentication required'): NextResponse {
  return err('UNAUTHORIZED', message, 401)
}

export function forbidden(message = 'Insufficient permissions'): NextResponse {
  return err('FORBIDDEN', message, 403)
}

export function notFound(resource = 'Resource'): NextResponse {
  return err('NOT_FOUND', `${resource} not found`, 404)
}

export function conflict(message: string): NextResponse {
  return err('CONFLICT', message, 409)
}

export function serverError(message = 'Internal server error'): NextResponse {
  return err('SERVER_ERROR', message, 500)
}

// ── Get IP from request ───────────────────────────────────────
function getIp(req: NextRequest): string {
  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    '127.0.0.1'
  )
}

// ── Parse + validate body ─────────────────────────────────────
async function parseBody<T>(
  req: NextRequest,
  schema?: ZodSchema<T>
): Promise<{ data: T | null; error: string | null }> {
  if (['GET', 'HEAD', 'DELETE'].includes(req.method)) {
    return { data: null, error: null }
  }
  try {
    const raw = await req.json()
    if (!schema) return { data: raw as T, error: null }
    const result = schema.safeParse(raw)
    if (!result.success) {
      const message = result.error.errors
        .map(e => `${e.path.join('.')}: ${e.message}`)
        .join(', ')
      return { data: null, error: message }
    }
    return { data: result.data, error: null }
  } catch {
    return { data: null, error: 'Invalid JSON body' }
  }
}

// ── Main guard ────────────────────────────────────────────────
export function guard<TBody = unknown>(
  opts: GuardOptions,
  handler: Handler<TBody>
) {
  return async (req: NextRequest, routeParams?: unknown): Promise<NextResponse | Response> => {
    const startedAt = Date.now()
    const ip = getIp(req)

    // Method check
    if (opts.method) {
      const allowed = Array.isArray(opts.method) ? opts.method : [opts.method]
      if (!allowed.includes(req.method)) {
        return err('METHOD_NOT_ALLOWED', `Method ${req.method} not allowed`, 405)
      }
    }

    // Auth: get session from Supabase
    let userId: string | null = null
    let userEmail: string | null = null
    let userRole: UserRole | null = null
    let tenantId: string | null = null
    let tenantName: string = 'unknown'
    let planTier: string = 'starter'
    let planType: string = 'flat_rate'

    try {
      const supabase = await createServerSupabase()
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()

      if (sessionError || !session) {
        return unauthorized()
      }

      // Pull user from DB to get role + tenant (source of truth, not JWT claims)
      const { data: user, error: userError } = await supabase
        .from('users')
        .select(`
          id, email, role, status, tenant_id,
          tenants!inner(name, plan_tier, plan_type, is_active, is_suspended)
        `)
        .eq('auth_id', session.user.id)
        .single()

      if (userError || !user) {
        return unauthorized('User account not found')
      }

      if (user.status !== 'active') {
        return forbidden('Account is not active')
      }

      const tenant = (user as { tenants: { name: string; plan_tier: string; plan_type: string; is_active: boolean; is_suspended: boolean } }).tenants

      if (!tenant.is_active || tenant.is_suspended) {
        return forbidden('Company account is suspended')
      }

      userId = user.id
      userEmail = user.email
      userRole = user.role as UserRole
      tenantId = user.tenant_id
      tenantName = tenant.name
      planTier = tenant.plan_tier
      planType = tenant.plan_type
    } catch (e) {
      await logger.error('Auth check failed in guard', e as Error, {
        route: req.nextUrl.pathname,
        method: req.method,
        ip_address: ip,
      })
      return serverError('Authentication service error')
    }

    // Role check
    if (opts.allowedRoles && !opts.allowedRoles.includes(userRole!)) {
      return forbidden(`Required role: ${opts.allowedRoles.join(' or ')}`)
    }

    // Parse + validate body
    const { data: body, error: bodyError } = await parseBody<TBody>(req, opts.schema)
    if (bodyError) {
      return err('VALIDATION_ERROR', bodyError, 422)
    }

    // Build context
    const ctx: RouteContext = {
      user: {
        id: userId!,
        email: userEmail!,
        role: userRole!,
        tenant_id: tenantId!,
        tenant_name: tenantName,
        plan_tier: planTier,
        plan_type: planType,
      },
      req,
      ip,
      startedAt,
    }

    // Execute handler with auto error capture
    try {
      const response = await handler(ctx, body as TBody)
      await logger.debug(`${req.method} ${req.nextUrl.pathname}`, {
        tenant_id: tenantId!,
        user_id: userId!,
        user_role: userRole!,
        route: req.nextUrl.pathname,
        method: req.method,
        duration_ms: Date.now() - startedAt,
        ip_address: ip,
      })
      return response
    } catch (e) {
      const duration = Date.now() - startedAt
      const error = e as Error
      await logger.error(
        error.message || 'Unhandled API error',
        error,
        {
          tenant_id: tenantId!,
          tenant_name: tenantName,
          user_id: userId!,
          user_email: userEmail!,
          user_role: userRole!,
          route: req.nextUrl.pathname,
          method: req.method,
          duration_ms: duration,
          ip_address: ip,
        }
      )
      return serverError()
    }
  }
}

// ── Public guard (no auth required) ──────────────────────────
export function publicGuard<TBody = unknown>(
  opts: { schema?: ZodSchema; method?: string | string[] },
  handler: (req: NextRequest, body: TBody) => Promise<NextResponse | Response>
) {
  return async (req: NextRequest): Promise<NextResponse | Response> => {
    if (opts.method) {
      const allowed = Array.isArray(opts.method) ? opts.method : [opts.method]
      if (!allowed.includes(req.method)) {
        return err('METHOD_NOT_ALLOWED', `Method ${req.method} not allowed`, 405)
      }
    }
    const { data: body, error: bodyError } = await parseBody<TBody>(req, opts.schema)
    if (bodyError) return err('VALIDATION_ERROR', bodyError, 422)
    try {
      return await handler(req, body as TBody)
    } catch (e) {
      const ip = getIp(req)
      await logger.error('Public route error', e as Error, {
        route: req.nextUrl.pathname,
        method: req.method,
        ip_address: ip,
      })
      return serverError()
    }
  }
}

// ── Common Zod schemas ────────────────────────────────────────
export const schemas = {
  uuid: z.string().uuid(),

  pagination: z.object({
    page: z.coerce.number().min(1).default(1),
    per_page: z.coerce.number().min(1).max(100).default(20),
  }),

  booking: z.object({
    itinerary_id: z.string().uuid().optional(),
    client_id: z.string().uuid().optional(),
    status: z.enum(['enquiry', 'quoted', 'confirmed', 'in_progress', 'completed', 'cancelled']).optional(),
    travel_start: z.string().date().optional(),
    travel_end: z.string().date().optional(),
    pax_adults: z.number().int().min(1).default(1),
    pax_children: z.number().int().min(0).default(0),
    special_requests: z.string().max(2000).optional(),
    internal_notes: z.string().max(2000).optional(),
    currency: z.string().length(3).default('KES'),
  }),

  client: z.object({
    full_name: z.string().min(2).max(200),
    email: z.string().email().optional(),
    phone: z.string().max(20).optional(),
    whatsapp: z.string().max(20).optional(),
    nationality: z.string().max(100).optional(),
    notes: z.string().max(2000).optional(),
    source: z.string().max(100).optional(),
  }),

  task: z.object({
    title: z.string().min(3).max(300),
    description: z.string().max(2000).optional(),
    assigned_to: z.string().uuid(),
    client_id: z.string().uuid().optional(),
    booking_id: z.string().uuid().optional(),
    due_at: z.string().datetime().optional(),
    notes: z.string().max(2000).optional(),
  }),

  invoice: z.object({
    booking_id: z.string().uuid().optional(),
    client_id: z.string().uuid().optional(),
    tax_rate: z.number().min(0).max(100).default(0),
    discount: z.number().min(0).default(0),
    currency: z.string().length(3).default('KES'),
    due_date: z.string().date().optional(),
    notes: z.string().max(2000).optional(),
    items: z.array(z.object({
      description: z.string().min(1),
      quantity: z.number().min(0.01),
      unit_price: z.number().min(0),
    })).min(1),
  }),

  costingSheet: z.object({
    itinerary_id: z.string().uuid().optional(),
    booking_id: z.string().uuid().optional(),
    title: z.string().min(3).max(300),
    tier: z.enum(['budget', 'mid_range', 'luxury', 'custom']).default('custom'),
    pax_adults: z.number().int().min(1),
    pax_children: z.number().int().min(0).default(0),
    markup_pct: z.number().min(0).max(100).default(0),
    currency: z.string().length(3).default('USD'),
    valid_from: z.string().date().optional(),
    valid_to: z.string().date().optional(),
    notes: z.string().max(2000).optional(),
  }),

  roomAllocation: z.object({
    costing_sheet_id: z.string().uuid(),
    hotel_id: z.string().uuid(),
    hotel_rate_id: z.string().uuid(),
    night_date: z.string().date(),
    room_type: z.enum(['single', 'double', 'triple']),
    quantity: z.number().int().min(1),
    pax_in_room: z.number().int().min(1),
  }),

  userInvite: z.object({
    email: z.string().email(),
    full_name: z.string().min(2).max(200),
    role: z.enum(['admin', 'user']),
    whatsapp_number: z.string().min(10).max(20),
  }),

  userVerify: z.object({
    user_id: z.string().uuid(),
    action: z.enum(['approve', 'reject']),
    role: z.enum(['admin', 'user']).optional(),
    rejection_reason: z.string().max(500).optional(),
  }),
}
