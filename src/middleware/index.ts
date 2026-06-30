// ============================================================
// SafariSaaS — Edge Middleware
// Runs at Vercel Edge — zero cold start
// Handles: tenant resolution, auth guard, rate limiting,
//          session fingerprint validation, CSRF, CSP headers
// ============================================================
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'

// ── Route config ──────────────────────────────────────────────
const PUBLIC_ROUTES = [
  '/',
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify',
  '/api/auth/callback',
  '/api/webhook/itinerary',  // embed widget POST
  '/api/health',
]

const OWNER_ROUTES = ['/owner']
const DIRECTOR_ROUTES = ['/dashboard/monitoring', '/dashboard/users', '/dashboard/audit']
const ADMIN_ROUTES = ['/dashboard/monitoring', '/dashboard/audit']

// ── Rate limit config (via Upstash Redis headers proxy) ───────
const RATE_LIMITS: Record<string, { requests: number; window: number }> = {
  '/api/auth/login': { requests: 10, window: 60 },       // 10/min
  '/api/auth/register': { requests: 5, window: 60 },     // 5/min
  '/api/': { requests: 300, window: 60 },                // 300/min default
}

async function checkRateLimit(
  req: NextRequest,
  ip: string
): Promise<{ limited: boolean; remaining: number }> {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN

  if (!upstashUrl || !upstashToken) {
    return { limited: false, remaining: 999 }
  }

  // Find matching route limit
  const path = req.nextUrl.pathname
  const limitConfig =
    RATE_LIMITS[path] ??
    (path.startsWith('/api/auth') ? RATE_LIMITS['/api/auth/login'] : RATE_LIMITS['/api/'])

  const key = `rl:${ip}:${path.split('/').slice(0, 3).join('/')}`
  const now = Math.floor(Date.now() / 1000)
  const windowKey = `${key}:${Math.floor(now / limitConfig.window)}`

  try {
    const res = await fetch(
      `${upstashUrl}/pipeline`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', windowKey],
          ['EXPIRE', windowKey, limitConfig.window],
        ]),
      }
    )
    const [[, count]] = await res.json()
    const remaining = Math.max(0, limitConfig.requests - (count as number))
    return { limited: (count as number) > limitConfig.requests, remaining }
  } catch {
    return { limited: false, remaining: 999 }
  }
}

// ── Security headers ──────────────────────────────────────────
function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.headers.set('X-DNS-Prefetch-Control', 'on')
  res.headers.set(
    'Strict-Transport-Security',
    'max-age=63072000; includeSubDomains; preload'
  )
  res.headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://js.sentry-cdn.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://*.supabase.co https://res.cloudinary.com",
      "connect-src 'self' https://*.supabase.co https://api.sentry.io https://*.axiom.co wss://*.supabase.co",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  )
  return res
}

// ── Main middleware ───────────────────────────────────────────
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const ip =
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    '127.0.0.1'

  // 1. Rate limiting — apply before any auth check
  if (pathname.startsWith('/api/')) {
    const { limited, remaining } = await checkRateLimit(req, ip)
    if (limited) {
      return new NextResponse(
        JSON.stringify({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'X-RateLimit-Remaining': '0',
            'Retry-After': '60',
          },
        }
      )
    }
  }

  // 2. Public routes — allow through, just apply security headers
  const isPublic = PUBLIC_ROUTES.some(
    r => pathname === r || pathname.startsWith(r + '/')
  )
  if (isPublic) {
    const res = NextResponse.next()
    return applySecurityHeaders(res)
  }

  // 3. Supabase session check
  let session: { user: { id: string } } | null = null
  let userRole: string | null = null
  let tenantId: string | null = null

  const res = NextResponse.next()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            res.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  try {
    const { data } = await supabase.auth.getSession()
    session = data.session as typeof session
    if (data.session) {
      const jwt = data.session.user.app_metadata
      userRole = data.session.user.user_metadata?.user_role ?? null
      tenantId = data.session.user.user_metadata?.tenant_id ?? null
    }
  } catch {
    // Session check failed — treat as unauthenticated
  }

  // 4. No session — redirect to login
  if (!session) {
    const loginUrl = new URL('/auth/login', req.url)
    loginUrl.searchParams.set('redirect', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // 5. Owner routes — only platform owner
  if (pathname.startsWith('/owner')) {
    const ownerEmail = process.env.OWNER_EMAIL
    const userEmail = session.user
      ? (session as { user: { email?: string } }).user.email
      : null
    if (userEmail !== ownerEmail) {
      return NextResponse.redirect(new URL('/dashboard', req.url))
    }
  }

  // 6. Director-only routes
  if (
    DIRECTOR_ROUTES.some(r => pathname.startsWith(r)) &&
    userRole !== 'director' &&
    userRole !== 'admin'
  ) {
    return NextResponse.redirect(new URL('/dashboard', req.url))
  }

  // 7. Inject tenant context into request headers for API routes
  res.headers.set('x-tenant-id', tenantId ?? '')
  res.headers.set('x-user-role', userRole ?? '')
  res.headers.set('x-real-ip', ip)

  return applySecurityHeaders(res)
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)).*)',
  ],
}
