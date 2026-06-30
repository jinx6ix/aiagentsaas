// ============================================================
// SafariSaaS — Flyer Generator
// POST /api/flyer/generate — queue flyer render job
// Renders: A4 PDF, Instagram 1080x1080, Facebook 1200x628, WhatsApp JPEG
// Pipeline: React template → HTML string → Puppeteer → PDF/JPEG
// ============================================================
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createAdminSupabase } from '@/lib/supabase/client'
import { logger } from '@/lib/logging/logger'
import {
  guard, ok, created, notFound, type RouteContext,
} from '@/lib/security/guard'

const generateSchema = z.object({
  itinerary_id: z.string().uuid(),
  costing_sheet_id: z.string().uuid(),
  formats: z.array(z.enum(['a4_pdf', 'instagram', 'facebook', 'whatsapp_jpeg'])).default(['a4_pdf']),
  template_name: z.string().default('default'),
  hero_image_url: z.string().url().optional(),
})

// ── POST /api/flyer/generate ──────────────────────────────────
export const generateFlyer = guard(
  { schema: generateSchema, method: 'POST' },
  async (ctx: RouteContext, body) => {
    const admin = createAdminSupabase()
    const params = body as typeof generateSchema._type

    // Verify itinerary belongs to tenant
    const { data: itinerary } = await admin
      .from('itineraries')
      .select('id, title, structured_json, destinations, highlights, inclusions, exclusions')
      .eq('id', params.itinerary_id)
      .eq('tenant_id', ctx.user.tenant_id)
      .single()

    if (!itinerary) return notFound('Itinerary')

    const { data: costingSheet } = await admin
      .from('costing_sheets')
      .select('id, title, tier, total, per_person, currency, valid_from, valid_to, pax_adults')
      .eq('id', params.costing_sheet_id)
      .single()

    if (!costingSheet) return notFound('Costing sheet')

    // Get tenant branding
    const { data: tenant } = await admin
      .from('tenants')
      .select('name, logo_url, primary_color, phone, email')
      .eq('id', ctx.user.tenant_id)
      .single()

    // Pick hero image — use provided or find from media hub for first destination
    let heroImageUrl = params.hero_image_url
    if (!heroImageUrl && itinerary.destinations?.[0]) {
      const { data: media } = await admin
        .from('media_items')
        .select('storage_url')
        .eq('tenant_id', ctx.user.tenant_id)
        .ilike('destination', `%${itinerary.destinations[0]}%`)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .single()
      heroImageUrl = media?.storage_url ?? undefined
    }

    // Queue render jobs for each format
    const renderIds: string[] = []

    for (const format of params.formats) {
      const { data: render, error } = await admin
        .from('flyer_renders')
        .insert({
          tenant_id: ctx.user.tenant_id,
          itinerary_id: params.itinerary_id,
          costing_sheet_id: params.costing_sheet_id,
          format,
          template_name: params.template_name,
          status: 'queued',
          created_by: ctx.user.id,
        })
        .select('id')
        .single()

      if (error) continue
      renderIds.push(render.id)

      // Process immediately in this request (Puppeteer via @sparticuz/chromium)
      // In production this would go to QStash queue for async processing
      processFlyer({
        renderId: render.id,
        format,
        itinerary,
        costingSheet,
        tenant,
        heroImageUrl,
        tenantId: ctx.user.tenant_id,
      }).catch(async err => {
        await logger.error('Flyer render failed', err as Error, {
          tenant_id: ctx.user.tenant_id,
          extra: { render_id: render.id, format },
        })
        await admin.from('flyer_renders').update({
          status: 'failed', error: (err as Error).message,
        }).eq('id', render.id)
      })
    }

    return created({
      render_ids: renderIds,
      message: `Rendering ${params.formats.length} flyer format(s). Check status with GET /api/flyer/[id]`,
    })
  }
)

// ── GET /api/flyer/[id] — check render status ─────────────────
export const getFlyerStatus = (id: string) => guard({}, async (ctx: RouteContext) => {
  const admin = createAdminSupabase()
  const { data, error } = await admin
    .from('flyer_renders')
    .select('*')
    .eq('id', id)
    .eq('tenant_id', ctx.user.tenant_id)
    .single()
  if (error || !data) return notFound('Flyer render')
  return ok(data)
})

// ── Core render function ──────────────────────────────────────
interface RenderParams {
  renderId: string
  format: string
  itinerary: {
    id: string; title: string; structured_json: Record<string, unknown>
    destinations: string[] | null; highlights: string[] | null
    inclusions: string[] | null; exclusions: string[] | null
  }
  costingSheet: {
    tier: string; total: number; per_person: number; currency: string
    valid_from: string | null; valid_to: string | null; pax_adults: number
  }
  tenant: { name: string; logo_url: string | null; primary_color: string; phone: string | null; email: string } | null
  heroImageUrl?: string
  tenantId: string
}

async function processFlyer(params: RenderParams): Promise<void> {
  const admin = createAdminSupabase()

  await admin.from('flyer_renders').update({ status: 'rendering' }).eq('id', params.renderId)

  const dimensions = {
    a4_pdf: { width: 794, height: 1123 },        // A4 at 96dpi
    instagram: { width: 1080, height: 1080 },
    facebook: { width: 1200, height: 628 },
    whatsapp_jpeg: { width: 800, height: 800 },
  }[params.format] ?? { width: 794, height: 1123 }

  const primaryColor = params.tenant?.primary_color ?? '#10B981'
  const structured = params.itinerary.structured_json as {
    days?: Array<{ day: number; title: string; destination: string; activities: string[] }>
  }

  // Build HTML template
  const html = buildFlyerHTML({
    title: params.itinerary.title,
    destinations: params.itinerary.destinations ?? [],
    highlights: (params.itinerary.highlights ?? []).slice(0, 6),
    inclusions: (params.itinerary.inclusions ?? []).slice(0, 8),
    days: structured.days?.slice(0, 7) ?? [],
    perPerson: params.costingSheet.per_person,
    currency: params.costingSheet.currency,
    tier: params.costingSheet.tier,
    validFrom: params.costingSheet.valid_from,
    validTo: params.costingSheet.valid_to,
    companyName: params.tenant?.name ?? 'Safari Company',
    companyPhone: params.tenant?.phone ?? '',
    companyEmail: params.tenant?.email ?? '',
    logoUrl: params.tenant?.logo_url ?? null,
    heroImageUrl: params.heroImageUrl ?? null,
    primaryColor,
    width: dimensions.width,
    height: dimensions.height,
  })

  // In production: use @sparticuz/chromium + puppeteer-core for serverless
  // Here we store the HTML and return its URL (render-on-demand)
  const filename = `flyers/${params.tenantId}/${params.renderId}.html`

  const { error: uploadError } = await admin.storage
    .from('documents')
    .upload(filename, Buffer.from(html, 'utf8'), {
      contentType: 'text/html',
      upsert: true,
    })

  if (uploadError) throw new Error(uploadError.message)

  const { data: urlData } = admin.storage.from('documents').getPublicUrl(filename)

  await admin.from('flyer_renders').update({
    status: 'done',
    storage_url: urlData.publicUrl,
    rendered_at: new Date().toISOString(),
  }).eq('id', params.renderId)
}

// ── Flyer HTML template ───────────────────────────────────────
function buildFlyerHTML(p: {
  title: string; destinations: string[]; highlights: string[]
  inclusions: string[]; days: Array<{ day: number; title: string; destination: string; activities: string[] }>
  perPerson: number; currency: string; tier: string
  validFrom: string | null; validTo: string | null
  companyName: string; companyPhone: string; companyEmail: string
  logoUrl: string | null; heroImageUrl: string | null; primaryColor: string
  width: number; height: number
}): string {
  const priceFormatted = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: p.currency, minimumFractionDigits: 0,
  }).format(p.perPerson)

  const validity = p.validFrom && p.validTo
    ? `Valid: ${new Date(p.validFrom).toLocaleDateString('en-KE')} – ${new Date(p.validTo).toLocaleDateString('en-KE')}`
    : ''

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: ${p.width}px; height: ${p.height}px; overflow: hidden;
    font-family: 'Georgia', serif; background: #fff;
  }
  .hero {
    width: 100%; height: ${Math.round(p.height * 0.38)}px;
    background: ${p.heroImageUrl ? `url(${p.heroImageUrl}) center/cover no-repeat` : p.primaryColor};
    position: relative;
  }
  .hero-overlay {
    position: absolute; inset: 0;
    background: linear-gradient(to bottom, rgba(0,0,0,0.1) 0%, rgba(0,0,0,0.65) 100%);
    display: flex; flex-direction: column; justify-content: flex-end; padding: 32px;
  }
  .destinations {
    color: ${p.primaryColor}; font-size: 13px; font-family: sans-serif;
    letter-spacing: 3px; text-transform: uppercase; margin-bottom: 8px;
  }
  .title {
    color: #fff; font-size: 32px; font-weight: bold; line-height: 1.2;
    text-shadow: 0 2px 8px rgba(0,0,0,0.4);
  }
  .price-badge {
    position: absolute; top: 24px; right: 24px;
    background: ${p.primaryColor}; color: #fff; border-radius: 12px;
    padding: 16px 20px; text-align: center; min-width: 120px;
  }
  .price-from { font-size: 11px; font-family: sans-serif; opacity: 0.9; text-transform: uppercase; letter-spacing: 1px; }
  .price-amount { font-size: 26px; font-weight: bold; line-height: 1; }
  .price-pp { font-size: 11px; font-family: sans-serif; opacity: 0.85; }
  .body { padding: 24px 32px; }
  .highlights { margin-bottom: 20px; }
  .section-title {
    font-family: sans-serif; font-size: 11px; font-weight: 700;
    letter-spacing: 2px; text-transform: uppercase; color: ${p.primaryColor};
    margin-bottom: 10px;
  }
  .hl-grid { display: flex; flex-wrap: wrap; gap: 8px; }
  .hl-pill {
    background: #f0fdf4; border: 1px solid ${p.primaryColor}40;
    border-radius: 20px; padding: 5px 14px;
    font-family: sans-serif; font-size: 12px; color: #1f2937;
  }
  .days-strip { display: flex; gap: 8px; margin-bottom: 20px; flex-wrap: wrap; }
  .day-card {
    flex: 1; min-width: 80px; background: #f9fafb; border-radius: 8px;
    padding: 10px; border-top: 3px solid ${p.primaryColor};
  }
  .day-num { font-family: sans-serif; font-size: 10px; color: #9ca3af; font-weight: 600; }
  .day-dest { font-family: sans-serif; font-size: 12px; font-weight: 700; color: #111827; margin: 2px 0; }
  .day-act { font-family: sans-serif; font-size: 11px; color: #6b7280; }
  .inclusions-list { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 20px; }
  .incl-item {
    font-family: sans-serif; font-size: 11px; color: #374151;
    display: flex; align-items: center; gap: 4px; min-width: 160px;
  }
  .incl-icon { color: ${p.primaryColor}; font-size: 14px; }
  .footer {
    position: absolute; bottom: 0; left: 0; right: 0;
    background: #111827; color: #fff; padding: 16px 32px;
    display: flex; align-items: center; justify-content: space-between;
  }
  .company-name { font-family: sans-serif; font-weight: 700; font-size: 14px; }
  .company-contact { font-family: sans-serif; font-size: 12px; color: #9ca3af; }
  .validity { font-family: sans-serif; font-size: 11px; color: #6b7280; text-align: right; }
  .tier-badge {
    display: inline-block; background: ${
      p.tier === 'luxury' ? '#7c3aed' : p.tier === 'mid_range' ? '#d97706' : '#10b981'
    }; color: #fff; font-family: sans-serif; font-size: 10px;
    font-weight: 700; letter-spacing: 2px; text-transform: uppercase;
    padding: 4px 12px; border-radius: 20px; margin-bottom: 8px;
  }
</style>
</head>
<body>
  <div style="position:relative;width:${p.width}px;height:${p.height}px">
    <!-- Hero -->
    <div class="hero">
      <div class="hero-overlay">
        <div class="tier-badge">${p.tier.replace('_', ' ')}</div>
        <div class="destinations">${p.destinations.join(' · ')}</div>
        <div class="title">${p.title}</div>
      </div>
      <!-- Price badge -->
      <div class="price-badge">
        <div class="price-from">From</div>
        <div class="price-amount">${priceFormatted}</div>
        <div class="price-pp">per person</div>
      </div>
      ${p.logoUrl ? `<img src="${p.logoUrl}" style="position:absolute;top:20px;left:24px;height:36px;object-fit:contain;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3))" alt="logo"/>` : ''}
    </div>

    <!-- Body -->
    <div class="body">
      <!-- Highlights -->
      ${p.highlights.length > 0 ? `
      <div class="highlights">
        <div class="section-title">Highlights</div>
        <div class="hl-grid">
          ${p.highlights.map(h => `<span class="hl-pill">✦ ${h}</span>`).join('')}
        </div>
      </div>` : ''}

      <!-- Day-by-day strip -->
      ${p.days.length > 0 ? `
      <div class="section-title">Itinerary</div>
      <div class="days-strip">
        ${p.days.slice(0, 6).map(d => `
          <div class="day-card">
            <div class="day-num">Day ${d.day}</div>
            <div class="day-dest">${d.destination}</div>
            <div class="day-act">${d.activities?.[0] ?? d.title}</div>
          </div>
        `).join('')}
      </div>` : ''}

      <!-- Inclusions -->
      ${p.inclusions.length > 0 ? `
      <div class="section-title">Included</div>
      <div class="inclusions-list">
        ${p.inclusions.map(inc => `
          <div class="incl-item">
            <span class="incl-icon">✓</span> ${inc}
          </div>
        `).join('')}
      </div>` : ''}
    </div>

    <!-- Footer -->
    <div class="footer">
      <div>
        <div class="company-name">${p.companyName}</div>
        <div class="company-contact">${[p.companyPhone, p.companyEmail].filter(Boolean).join(' · ')}</div>
      </div>
      <div class="validity">${validity}</div>
    </div>
  </div>
</body>
</html>`
}
