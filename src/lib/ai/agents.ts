// ============================================================
// SafariSaaS — NVIDIA NIM AI Agents
// Four agents:
//   1. Booking agent   — parse inquiry → draft quote
//   2. Itinerary agent — brief → day-by-day plan
//   3. CRM agent       — score leads + draft follow-ups
//   4. Report agent    — natural language → data query
// ============================================================
import { createAdminSupabase } from '@/lib/supabase/client'
import { logger } from '@/lib/logging/logger'

const NIM_API_KEY = process.env.NVIDIA_NIM_API_KEY!
const NIM_BASE_URL = process.env.NVIDIA_NIM_BASE_URL ?? 'https://integrate.api.nvidia.com/v1'
const NIM_MODEL = process.env.NVIDIA_NIM_MODEL ?? 'minimax/minimax-m3'

async function nimChat(prompt: string, systemPrompt: string): Promise<string> {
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
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`NVIDIA NIM error ${response.status}: ${errText}`)
  }

  const data = await response.json()
  return data.choices?.[0]?.message?.content ?? ''
}

function parseJSON<T>(raw: string): T {
  const clean = raw.replace(/```json|```/g, '').trim()
  return JSON.parse(clean) as T
}

// ─────────────────────────────────────────────────────────────
// AGENT 1: BOOKING AGENT
// Input: raw inquiry text (email/WhatsApp message)
// Output: structured quote draft
// ─────────────────────────────────────────────────────────────
export interface BookingDraft {
  client_name: string | null
  client_email: string | null
  client_phone: string | null
  destinations: string[]
  travel_start: string | null
  travel_end: string | null
  pax_adults: number
  pax_children: number
  budget_hint: string | null
  special_requests: string[]
  suggested_itineraries: string[]
  draft_response: string
  confidence: number  // 0-1
}

export async function bookingAgent(inquiryText: string): Promise<BookingDraft> {
  const systemPrompt = `You are an expert safari booking assistant. Parse customer inquiries and extract structured booking information. Always return valid JSON only, no markdown, no explanation.`

  const prompt = `Parse this safari inquiry and return a JSON object:
{
  "client_name": "string or null",
  "client_email": "string or null",
  "client_phone": "string or null",
  "destinations": ["string"],
  "travel_start": "YYYY-MM-DD or null",
  "travel_end": "YYYY-MM-DD or null",
  "pax_adults": number,
  "pax_children": number,
  "budget_hint": "string describing budget level or null",
  "special_requests": ["string"],
  "suggested_itineraries": ["suggested itinerary names based on destinations"],
  "draft_response": "a professional, warm 2-3 paragraph response to send to the client",
  "confidence": 0.0-1.0
}

Inquiry:
${inquiryText}`

  const raw = await nimChat(prompt, systemPrompt)
  try {
    return parseJSON<BookingDraft>(raw)
  } catch {
    // Partial failure — return what we can
    return {
      client_name: null, client_email: null, client_phone: null,
      destinations: [], travel_start: null, travel_end: null,
      pax_adults: 1, pax_children: 0, budget_hint: null,
      special_requests: [], suggested_itineraries: [],
      draft_response: raw.slice(0, 500),
      confidence: 0.3,
    }
  }
}

// ─────────────────────────────────────────────────────────────
// AGENT 2: ITINERARY BUILDER AGENT
// Input: brief (destination, days, budget, interests)
// Output: full day-by-day itinerary plan
// ─────────────────────────────────────────────────────────────
export interface ItineraryBrief {
  destinations: string[]
  days: number
  budget_tier: 'budget' | 'mid_range' | 'luxury'
  interests: string[]
  pax_adults: number
  pax_children: number
  special_requirements: string[]
  travel_start?: string
}

export interface BuiltItinerary {
  title: string
  overview: string
  days: Array<{
    day: number
    title: string
    destination: string
    activities: string[]
    accommodation: string
    meals: { breakfast: boolean; lunch: boolean; dinner: boolean }
    transport: string
    distance_km: number | null
    highlights: string[]
  }>
  inclusions: string[]
  exclusions: string[]
  highlights: string[]
  best_time_to_visit: string
  tips: string[]
}

export async function itineraryAgent(brief: ItineraryBrief): Promise<BuiltItinerary> {
  const systemPrompt = `You are an expert Kenya and East Africa safari guide with 20 years of experience. Create detailed, accurate, inspiring safari itineraries. Return valid JSON only.`

  const prompt = `Create a ${brief.days}-day ${brief.budget_tier} safari itinerary for ${brief.destinations.join(', ')}.

Party: ${brief.pax_adults} adults, ${brief.pax_children} children
Interests: ${brief.interests.join(', ')}
Special requirements: ${brief.special_requirements.join(', ') || 'none'}

Return this exact JSON structure:
{
  "title": "evocative itinerary name",
  "overview": "2-3 paragraph description",
  "days": [
    {
      "day": 1,
      "title": "Day title",
      "destination": "location name",
      "activities": ["activity 1", "activity 2"],
      "accommodation": "property name and type",
      "meals": { "breakfast": true, "lunch": true, "dinner": true },
      "transport": "how they travel",
      "distance_km": 150,
      "highlights": ["highlight 1"]
    }
  ],
  "inclusions": ["what is included"],
  "exclusions": ["what is not included"],
  "highlights": ["top 5 highlights"],
  "best_time_to_visit": "months/seasons",
  "tips": ["practical tips"]
}`

  const raw = await nimChat(prompt, systemPrompt)
  return parseJSON<BuiltItinerary>(raw)
}

// ─────────────────────────────────────────────────────────────
// AGENT 3: CRM AGENT
// Input: client data + interaction history
// Output: lead score + follow-up draft
// ─────────────────────────────────────────────────────────────
export interface CRMAnalysis {
  lead_score: number        // 0-100
  score_reasoning: string
  urgency: 'hot' | 'warm' | 'cold'
  recommended_action: string
  follow_up_draft: string
  next_action_at: string    // ISO date suggestion
  potential_value: string   // "high/medium/low + why"
}

export async function crmAgent(clientData: {
  full_name: string
  source: string | null
  notes: string | null
  interactions: Array<{ type: string; summary: string; outcome: string | null; created_at: string }>
  days_since_first_contact: number
  booking_count: number
}): Promise<CRMAnalysis> {
  const systemPrompt = `You are an expert safari sales CRM analyst. Score leads and suggest follow-up actions. Return valid JSON only.`

  const prompt = `Analyse this safari client and return a JSON lead assessment:

Client: ${clientData.full_name}
Source: ${clientData.source ?? 'unknown'}
Notes: ${clientData.notes ?? 'none'}
Days since first contact: ${clientData.days_since_first_contact}
Previous bookings: ${clientData.booking_count}

Interaction history:
${clientData.interactions.map(i => `- ${i.type} (${i.created_at.split('T')[0]}): ${i.summary}. Outcome: ${i.outcome ?? 'not recorded'}`).join('\n')}

Return:
{
  "lead_score": 0-100,
  "score_reasoning": "why this score",
  "urgency": "hot|warm|cold",
  "recommended_action": "specific next step",
  "follow_up_draft": "professional follow-up message to send",
  "next_action_at": "YYYY-MM-DD (suggested date for follow-up)",
  "potential_value": "high/medium/low — brief reason"
}`

  const raw = await nimChat(prompt, systemPrompt)
  return parseJSON<CRMAnalysis>(raw)
}

// ─────────────────────────────────────────────────────────────
// AGENT 4: REPORT AGENT
// Input: natural language question + tenant context
// Output: structured answer with data
// ─────────────────────────────────────────────────────────────
export interface ReportAnswer {
  question_understood: string
  answer: string
  key_metrics: Array<{ label: string; value: string | number; unit?: string }>
  chart_suggestion: 'bar' | 'line' | 'pie' | 'table' | 'none'
  follow_up_questions: string[]
}

export async function reportAgent(
  question: string,
  tenantId: string
): Promise<ReportAnswer> {
  const admin = createAdminSupabase()

  // Gather context data for the question
  const [bookings, clients, invoices, tasks] = await Promise.all([
    admin.from('bookings').select('status, total_cost, currency, travel_start, created_at, pax_adults, pax_children')
      .eq('tenant_id', tenantId).is('deleted_at', null).limit(500),
    admin.from('clients').select('lead_score, source, created_at, assigned_to')
      .eq('tenant_id', tenantId).is('deleted_at', null).limit(500),
    admin.from('invoices').select('total, status, currency, created_at')
      .eq('tenant_id', tenantId).is('deleted_at', null).limit(500),
    admin.from('tasks').select('status, created_at, due_at, completed_at')
      .eq('tenant_id', tenantId).is('deleted_at', null).limit(200),
  ])

  const context = {
    bookings_summary: {
      total: bookings.data?.length ?? 0,
      by_status: (bookings.data ?? []).reduce((acc: Record<string, number>, b) => {
        acc[b.status] = (acc[b.status] ?? 0) + 1; return acc
      }, {}),
      total_revenue: (bookings.data ?? []).reduce((s, b) => s + (b.total_cost ?? 0), 0),
    },
    clients_summary: {
      total: clients.data?.length ?? 0,
      avg_lead_score: clients.data?.length
        ? Math.round((clients.data ?? []).reduce((s, c) => s + (c.lead_score ?? 0), 0) / clients.data.length)
        : 0,
    },
    invoices_summary: {
      total: invoices.data?.length ?? 0,
      paid: (invoices.data ?? []).filter(i => i.status === 'paid').length,
      total_invoiced: (invoices.data ?? []).reduce((s, i) => s + (i.total ?? 0), 0),
    },
    tasks_summary: {
      total: tasks.data?.length ?? 0,
      completed: (tasks.data ?? []).filter(t => t.status === 'completed').length,
      overdue: (tasks.data ?? []).filter(t => t.status === 'overdue').length,
    },
  }

  const systemPrompt = `You are a business intelligence analyst for a safari tour company. Answer questions about the company's data accurately and concisely. Return valid JSON only.`

  const prompt = `Answer this business question using the provided data summary:

Question: "${question}"

Data:
${JSON.stringify(context, null, 2)}

Return:
{
  "question_understood": "rephrase the question to confirm understanding",
  "answer": "clear, direct answer in 2-4 sentences",
  "key_metrics": [
    { "label": "metric name", "value": "value", "unit": "optional unit" }
  ],
  "chart_suggestion": "bar|line|pie|table|none",
  "follow_up_questions": ["related question 1", "related question 2"]
}`

  const raw = await nimChat(prompt, systemPrompt)
  return parseJSON<ReportAnswer>(raw)
}

// ── Agent API route handlers ──────────────────────────────────
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { guard, ok, type RouteContext } from '@/lib/security/guard'

export const bookingAgentRoute = guard(
  { schema: z.object({ inquiry: z.string().min(10).max(5000) }), method: 'POST' },
  async (_ctx: RouteContext, body) => {
    const { inquiry } = body as { inquiry: string }
    const result = await bookingAgent(inquiry)
    return ok(result)
  }
)

export const itineraryAgentRoute = guard(
  {
    schema: z.object({
      destinations: z.array(z.string()).min(1),
      days: z.number().int().min(1).max(30),
      budget_tier: z.enum(['budget', 'mid_range', 'luxury']),
      interests: z.array(z.string()).default([]),
      pax_adults: z.number().int().min(1),
      pax_children: z.number().int().min(0).default(0),
      special_requirements: z.array(z.string()).default([]),
    }),
    method: 'POST',
  },
  async (_ctx: RouteContext, body) => {
    const result = await itineraryAgent(body as ItineraryBrief)
    return ok(result)
  }
)

export const reportAgentRoute = guard(
  { schema: z.object({ question: z.string().min(5).max(500) }), method: 'POST' },
  async (ctx: RouteContext, body) => {
    const { question } = body as { question: string }
    const result = await reportAgent(question, ctx.user.tenant_id)
    return ok(result)
  }
)
