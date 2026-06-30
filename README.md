# SafariSaaS — Multi-tenant Safari Tour Management Platform

A production-grade SaaS platform for safari and tour companies across Africa.
Built on Next.js 14 · Supabase · NVIDIA NIM · Upstash · Cloudflare · Vercel.

---

## Architecture

```
Browser → Cloudflare WAF/CDN → Vercel Edge (auth + rate limit)
       → Vercel Serverless (API routes)
       → Upstash Redis (cache + queues)
       → Supabase Postgres + PgBouncer (RLS enforced)
       → Supabase Storage (media + PDFs)
```

### Role hierarchy per company
```
Platform Owner (you)
  └── Director        — full company access + billing + monitoring
        └── Admin     — operational access, no billing, monitors users
              └── User — scoped to own records + assigned tasks
```

---

## Setup

### 1. Clone and install
```bash
git clone https://github.com/yourorg/safarisaas
cd safarisaas
npm install
```

### 2. Environment variables
```bash
cp .env.example .env.local
# Fill in all values — see .env.example for documentation
```

### 3. Supabase setup
```bash
npx supabase login
npx supabase link --project-ref your-project-ref
npx supabase db push                    # runs 001_initial_schema.sql
npx supabase functions deploy purge-deleted
npx supabase functions deploy heartbeat-cleanup
```

### 4. Cloudflare setup
- Point your domain to Vercel via Cloudflare (orange cloud ON)
- Enable WAF managed rules (OWASP Core Ruleset)
- Enable DDoS protection (automatic)
- Enable Bot Fight Mode
- Set up a Rate Limiting rule: 300 req/min per IP to /api/*

### 5. Sentry setup
```bash
npx @sentry/wizard@latest -i nextjs
# Follow prompts — this creates sentry.client.config.ts and sentry.server.config.ts
```

### 6. Deploy to Vercel
```bash
vercel --prod
# Set all .env.example variables in Vercel dashboard
```

### 7. Cron jobs
In Supabase dashboard → Edge Functions → Schedule:
- `purge-deleted`: every hour `0 * * * *`
- `heartbeat-cleanup`: every 5 minutes `*/5 * * * *`

---

## File structure

```
safarisaas/
├── supabase/
│   ├── migrations/
│   │   └── 001_initial_schema.sql   ← ALL tables, RLS, triggers, indexes
│   └── functions/
│       ├── purge-deleted/           ← Soft delete purge cron
│       └── heartbeat-cleanup/       ← Clean stale sessions
│
└── src/
    ├── app/
    │   ├── auth/                    ← Login, register, invite, verify
    │   ├── dashboard/               ← Main app (bookings, CRM, tasks, etc.)
    │   ├── owner/                   ← Platform owner dashboard
    │   └── api/
    │       ├── bookings/            ← CRUD + soft delete
    │       ├── tasks/               ← Assign, accept, complete
    │       ├── users/               ← Invite, register, verify
    │       ├── monitoring/          ← Activity, idle, flags, audit
    │       ├── owner/               ← Platform health, errors, tenants
    │       ├── heartbeat/           ← Session activity ping
    │       ├── costing/             ← Multi-sheet costing engine
    │       ├── itineraries/         ← PDF/URL/embed ingestion
    │       ├── flyer/               ← Flyer generation
    │       └── notifications/       ← WhatsApp + email + in-app
    │
    ├── components/
    │   ├── ui/                      ← Buttons, inputs, modals, tables
    │   ├── dashboard/               ← Module-specific components
    │   ├── monitoring/              ← Activity feed, idle tracker, flags
    │   ├── owner/                   ← Platform health panels
    │   └── auth/                    ← Login, invite, verify forms
    │
    ├── lib/
    │   ├── supabase/client.ts       ← Server, admin, browser clients
    │   ├── security/guard.ts        ← Route guard + Zod schemas
    │   ├── logging/logger.ts        ← Structured logger + WhatsApp alerts
    │   ├── notifications/service.ts ← WhatsApp + email + in-app
    │   ├── ai/                      ← NVIDIA NIM agents
    │   ├── costing/                 ← Multi-tier costing engine
    │   ├── flyer/                   ← Puppeteer flyer renderer
    │   └── itinerary/               ← URL scraper, PDF parser, embed
    │
    ├── middleware/index.ts           ← Edge middleware (auth + rate limit + headers)
    ├── hooks/useHeartbeat.ts         ← 60s heartbeat ping
    └── types/index.ts                ← Full TypeScript types
```

---

## Key design decisions

| Decision | Choice | Reason |
|---|---|---|
| Tenant isolation | Supabase RLS on every table | DB-level enforcement, not just app-level |
| Ownership enforcement | `created_by = auth.uid()` RLS policies | Users can only edit/delete own records |
| Edit permission grants | `record_permissions` table | Timed, audited, revocable access grants |
| Soft delete | `deleted_at` + 24hr cron purge | Recovery window, audit trail preserved |
| Error alerting | WhatsApp (ERROR) + Email + SMS (FATAL) | Instant, mobile-native for Africa |
| Rate limiting | Upstash Redis sliding window | Serverless-compatible, per-IP + per-tenant |
| AI agents | NVIDIA NIM `minimax/minimax-m3` | Booking, itinerary, CRM, report agents |
| Scale | Cloudflare CDN + Vercel Edge + PgBouncer | 1M+ req/min headroom |
| Fake data detection | Postgres trigger + pg_trgm | Server-side, can't be bypassed from UI |
| Idleness tracking | 60s heartbeat + threshold flags | Non-invasive, director-visible |

---

## Build order (remaining)

- [x] Supabase schema (001_initial_schema.sql)
- [x] TypeScript types
- [x] Supabase client factory
- [x] Structured logger + WhatsApp alerts
- [x] Edge middleware (auth + rate limit + CSP)
- [x] Notification service (WhatsApp + email + in-app)
- [x] API route guard + Zod schemas
- [x] Bookings API
- [x] Tasks API (with notifications)
- [x] Users API (invite + self-register + verify + seat billing)
- [x] Monitoring API (activity, idle, flags, audit)
- [x] Owner API (platform health, errors, tenants, revenue)
- [x] Heartbeat API + hook
- [x] Soft delete purge Edge Function
- [ ] CRM API (clients + interactions)
- [ ] Invoicing + Payments API (M-Pesa + Stripe)
- [ ] Vehicles + Guides API
- [ ] Costing engine (multi-sheet + room builder)
- [ ] Itinerary ingestion (PDF + URL scraper + embed widget)
- [ ] NVIDIA NIM AI agents
- [ ] Flyer generator (Puppeteer + React template)
- [ ] Dashboard UI (all modules)
- [ ] Director monitoring panel UI
- [ ] Owner platform dashboard UI
- [ ] Auth pages (login, register, invite, verify)
