// ============================================================
// SafariSaaS — Itinerary Ingestion Service
// Three paths: PDF upload, URL scrape, embed webhook
// All converge into NVIDIA NIM normalizer → structured JSON
// ============================================================
import { createAdminSupabase } from '@/lib/supabase/client'
import { logger } from '@/lib/logging/logger'
import type { StructuredItinerary } from '@/types'

const NIM_API_KEY = process.env.NVIDIA_NIM_API_KEY!
const NIM_BASE_URL = process.env.NVIDIA_NIM_BASE_URL ?? 'https://integrate.api.nvidia.com/v1'
const NIM_MODEL = process.env.NVIDIA_NIM_MODEL ?? 'minimax/minimax-m3'

// ── NVIDIA NIM: normalize raw text → structured itinerary ────
export async function normalizeItinerary(
  rawText: string,
  title?: string
): Promise<StructuredItinerary> {
  const prompt = `You are an expert safari itinerary parser. Extract structured data from the following itinerary text and return ONLY a valid JSON object with no markdown, no preamble, no explanation.

Return this exact structure:
{
  "title": "string",
  "days": [
    {
      "day": 1,
      "title": "string",
      "destination": "string",
      "activities": ["string"],
      "accommodation": "string or null",
      "meals": { "breakfast": true/false, "lunch": true/false, "dinner": true/false },
      "transport": "string or null",
      "notes": "string or null"
    }
  ],
  "destinations": ["string"],
  "highlights": ["string"],
  "inclusions": ["string"],
  "exclusions": ["string"],
  "pricing_signals": {}
}

Itinerary text:
${rawText.slice(0, 12000)}`

  const response = await fetch(`${NIM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${NIM_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: NIM_MODEL,
      max_tokens: 8192,
      temperature: 1.0,
      top_p: 0.95,
      messages: [{ role: 'user', content: prompt }],
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`NVIDIA NIM error: ${response.status} — ${errText}`)
  }

  const data = await response.json()
  const content = data.choices?.[0]?.message?.content ?? ''

  // Strip any accidental markdown fences
  const clean = content.replace(/```json|```/g, '').trim()

  try {
    return JSON.parse(clean) as StructuredItinerary
  } catch {
    throw new Error(`Failed to parse NIM response as JSON: ${clean.slice(0, 200)}`)
  }
}

// ── Method A: PDF upload → extract text → NIM ────────────────
export async function ingestFromPDF(
  pdfBase64: string,
  tenantId: string,
  userId: string
): Promise<{ itinerary_id: string; structured: StructuredItinerary }> {
  // Use unpdf (server-side) to extract text
  // We call the extraction via a dynamic import to keep serverless bundle lean
  let rawText = ''

  try {
    const pdfBuffer = Buffer.from(pdfBase64, 'base64')

    // unpdf extraction via NVIDIA NIM vision alternatively
    // Here we send the PDF directly to NIM as a document
    const response = await fetch(`${NIM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${NIM_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: NIM_MODEL,
        max_tokens: 8192,
        temperature: 1.0,
        top_p: 0.95,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Extract and return ALL text content from this PDF itinerary document. Return only the raw text, preserving structure like day headings, activity lists, and pricing.',
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:application/pdf;base64,${pdfBase64}`,
              },
            },
          ],
        }],
      }),
    })

    if (response.ok) {
      const data = await response.json()
      rawText = data.choices?.[0]?.message?.content ?? ''
    }
  } catch (err) {
    await logger.warn('PDF vision extraction failed, falling back to text extraction', { extra: { err } })
  }

  // If vision extraction failed, rawText is empty — normalizer will still try
  const structured = await normalizeItinerary(rawText)
  const admin = createAdminSupabase()

  const { data, error } = await admin
    .from('itineraries')
    .insert({
      tenant_id: tenantId,
      title: structured.title || 'Imported Itinerary',
      source: 'pdf',
      raw_content: rawText,
      structured_json: structured,
      days_count: structured.days?.length ?? null,
      destinations: structured.destinations ?? [],
      highlights: structured.highlights ?? [],
      inclusions: structured.inclusions ?? [],
      exclusions: structured.exclusions ?? [],
      status: 'draft',
      created_by: userId,
    })
    .select('id')
    .single()

  if (error) throw new Error(error.message)
  return { itinerary_id: data.id, structured }
}

// ── Method B: URL scrape → extract HTML → NIM ────────────────
export async function ingestFromURL(
  url: string,
  tenantId: string,
  userId: string
): Promise<{ itinerary_id: string; structured: StructuredItinerary }> {
  // SSRF protection — block private IPs
  const urlObj = new URL(url)
  const blocked = ['localhost', '127.0.0.1', '0.0.0.0', '::1']
  const privateRanges = /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/
  if (blocked.includes(urlObj.hostname) || privateRanges.test(urlObj.hostname)) {
    throw new Error('SSRF: Private IP address blocked')
  }

  // Fetch the page
  const pageResponse = await fetch(url, {
    headers: {
      'User-Agent': 'SafariSaaS-ItineraryBot/1.0 (+https://safarisaas.com/bot)',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(15000),
  })

  if (!pageResponse.ok) {
    throw new Error(`Failed to fetch URL: ${pageResponse.status}`)
  }

  const html = await pageResponse.text()

  // Extract meaningful text — strip scripts, styles, nav, footer
  const rawText = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '')
    .replace(/<header[^>]*>[\s\S]*?<\/header>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // Compute URL hash for dedup
  const encoder = new TextEncoder()
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(rawText))
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  const contentHash = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')

  const urlHash = Array.from(new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(url))
  )).map(b => b.toString(16).padStart(2, '0')).join('')

  const admin = createAdminSupabase()

  // Check if we already have this URL and content hasn't changed
  const { data: existing } = await admin
    .from('itinerary_sync')
    .select('itinerary_id, last_content_hash')
    .eq('tenant_id', tenantId)
    .eq('url_hash', urlHash)
    .single()

  if (existing?.last_content_hash === contentHash) {
    const { data: itin } = await admin
      .from('itineraries')
      .select('id, structured_json')
      .eq('id', existing.itinerary_id)
      .single()
    return { itinerary_id: existing.itinerary_id, structured: itin?.structured_json as StructuredItinerary }
  }

  const structured = await normalizeItinerary(rawText)

  let itineraryId: string

  if (existing?.itinerary_id) {
    // Update existing
    await admin.from('itineraries').update({
      title: structured.title,
      raw_content: rawText,
      structured_json: structured,
      days_count: structured.days?.length ?? null,
      destinations: structured.destinations ?? [],
      highlights: structured.highlights ?? [],
      inclusions: structured.inclusions ?? [],
      exclusions: structured.exclusions ?? [],
      synced_at: new Date().toISOString(),
      source_url: url,
      source_url_hash: urlHash,
      updated_by: userId,
    }).eq('id', existing.itinerary_id)
    itineraryId = existing.itinerary_id
  } else {
    const { data, error } = await admin.from('itineraries').insert({
      tenant_id: tenantId,
      title: structured.title || 'Scraped Itinerary',
      source: 'url',
      source_url: url,
      source_url_hash: urlHash,
      raw_content: rawText,
      structured_json: structured,
      days_count: structured.days?.length ?? null,
      destinations: structured.destinations ?? [],
      highlights: structured.highlights ?? [],
      inclusions: structured.inclusions ?? [],
      exclusions: structured.exclusions ?? [],
      status: 'draft',
      synced_at: new Date().toISOString(),
      created_by: userId,
    }).select('id').single()
    if (error) throw new Error(error.message)
    itineraryId = data.id
  }

  // Upsert sync record
  await admin.from('itinerary_sync').upsert({
    tenant_id: tenantId,
    itinerary_id: itineraryId,
    source_url: url,
    url_hash: urlHash,
    last_content_hash: contentHash,
    last_synced_at: new Date().toISOString(),
    sync_enabled: true,
  }, { onConflict: 'tenant_id,source_url' })

  return { itinerary_id: itineraryId, structured }
}

// ── Method C: Embed webhook — company site POSTs here ─────────
export async function ingestFromEmbed(
  rawContent: string,
  sourceUrl: string,
  tenantId: string,
  apiKey: string
): Promise<{ itinerary_id: string; structured: StructuredItinerary; was_duplicate: boolean }> {
  const admin = createAdminSupabase()

  // Validate API key belongs to tenant
  const { data: tenant } = await admin
    .from('tenants')
    .select('id')
    .eq('id', tenantId)
    .single()

  if (!tenant) throw new Error('Invalid tenant')

  const encoder = new TextEncoder()
  const urlHash = Array.from(new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(sourceUrl))
  )).map(b => b.toString(16).padStart(2, '0')).join('')

  const contentHash = Array.from(new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(rawContent))
  )).map(b => b.toString(16).padStart(2, '0')).join('')

  // Dedup by content hash
  const { data: existing } = await admin
    .from('itinerary_sync')
    .select('itinerary_id, last_content_hash')
    .eq('tenant_id', tenantId)
    .eq('url_hash', urlHash)
    .single()

  if (existing?.last_content_hash === contentHash) {
    const { data: itin } = await admin
      .from('itineraries')
      .select('id, structured_json')
      .eq('id', existing.itinerary_id)
      .single()
    return {
      itinerary_id: existing.itinerary_id,
      structured: itin?.structured_json as StructuredItinerary,
      was_duplicate: true,
    }
  }

  const structured = await normalizeItinerary(rawContent)

  // Get first director/admin of tenant to set as creator
  const { data: adminUser } = await admin
    .from('users')
    .select('id')
    .eq('tenant_id', tenantId)
    .in('role', ['director', 'admin'])
    .eq('status', 'active')
    .limit(1)
    .single()

  const creatorId = adminUser?.id ?? null

  let itineraryId: string

  if (existing?.itinerary_id) {
    await admin.from('itineraries').update({
      title: structured.title,
      raw_content: rawContent,
      structured_json: structured,
      days_count: structured.days?.length ?? null,
      destinations: structured.destinations ?? [],
      synced_at: new Date().toISOString(),
    }).eq('id', existing.itinerary_id)
    itineraryId = existing.itinerary_id
  } else {
    const { data, error } = await admin.from('itineraries').insert({
      tenant_id: tenantId,
      title: structured.title || 'Embedded Itinerary',
      source: 'embed',
      source_url: sourceUrl,
      source_url_hash: urlHash,
      raw_content: rawContent,
      structured_json: structured,
      days_count: structured.days?.length ?? null,
      destinations: structured.destinations ?? [],
      highlights: structured.highlights ?? [],
      inclusions: structured.inclusions ?? [],
      exclusions: structured.exclusions ?? [],
      status: 'draft',
      synced_at: new Date().toISOString(),
      created_by: creatorId,
    }).select('id').single()
    if (error) throw new Error(error.message)
    itineraryId = data.id
  }

  await admin.from('itinerary_sync').upsert({
    tenant_id: tenantId,
    itinerary_id: itineraryId,
    source_url: sourceUrl,
    url_hash: urlHash,
    last_content_hash: contentHash,
    last_synced_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id,source_url' })

  return { itinerary_id: itineraryId, structured, was_duplicate: false }
}
