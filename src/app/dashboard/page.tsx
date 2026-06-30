'use client'
// ============================================================
// SafariSaaS — Dashboard Home Page
// Shows KPIs, recent bookings, pending tasks, AI query box
// ============================================================
import { useEffect, useState } from 'react'
import type { UserRole } from '@/types'

interface KPI {
  label: string
  value: string | number
  change?: string
  changeUp?: boolean
  icon: string
  color: string
}

interface RecentBooking {
  id: string; reference: string; status: string
  client?: { full_name: string }
  travel_start: string | null; total_cost: number | null; currency: string
}

interface PendingTask {
  id: string; title: string; due_at: string | null; status: string
  assigner?: { full_name: string }
  client?: { full_name: string }
}

interface AIAnswer {
  question_understood: string
  answer: string
  key_metrics: Array<{ label: string; value: string | number; unit?: string }>
}

const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  enquiry:     { bg: '#eff6ff', text: '#3b82f6' },
  quoted:      { bg: '#fef3c7', text: '#d97706' },
  confirmed:   { bg: '#f0fdf4', text: '#16a34a' },
  in_progress: { bg: '#f5f3ff', text: '#7c3aed' },
  completed:   { bg: '#f0fdf4', text: '#15803d' },
  cancelled:   { bg: '#fef2f2', text: '#dc2626' },
}

export default function DashboardHome({ userRole }: { userRole: UserRole }) {
  const [kpis, setKpis] = useState<KPI[]>([])
  const [recentBookings, setRecentBookings] = useState<RecentBooking[]>([])
  const [pendingTasks, setPendingTasks] = useState<PendingTask[]>([])
  const [aiQuestion, setAiQuestion] = useState('')
  const [aiAnswer, setAiAnswer] = useState<AIAnswer | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => { fetchDashboard() }, [])

  const fetchDashboard = async () => {
    setLoading(true)
    await Promise.all([fetchKPIs(), fetchBookings(), fetchTasks()])
    setLoading(false)
  }

  const fetchKPIs = async () => {
    const [bookingsRes, clientsRes, invoicesRes, tasksRes] = await Promise.all([
      fetch('/api/bookings?per_page=1'),
      fetch('/api/clients?per_page=1'),
      fetch('/api/invoices?per_page=1'),
      fetch('/api/tasks?status=pending&per_page=1'),
    ])

    const [b, c, i, t] = await Promise.all([
      bookingsRes.json(), clientsRes.json(), invoicesRes.json(), tasksRes.json(),
    ])

    const items: KPI[] = [
      {
        label: 'Total Bookings', value: b.data?.total ?? 0,
        icon: '📋', color: '#3b82f6',
      },
      {
        label: 'Clients', value: c.data?.total ?? 0,
        icon: '👤', color: '#10b981',
      },
      {
        label: 'Pending Invoices', value: i.data?.total ?? 0,
        icon: '📄', color: '#f59e0b',
      },
      {
        label: 'My Open Tasks', value: t.data?.total ?? 0,
        icon: '✅', color: '#8b5cf6',
      },
    ]
    setKpis(items)
  }

  const fetchBookings = async () => {
    const res = await fetch('/api/bookings?per_page=5')
    if (res.ok) {
      const { data } = await res.json()
      setRecentBookings(data?.items ?? [])
    }
  }

  const fetchTasks = async () => {
    const res = await fetch('/api/tasks?status=pending&per_page=5')
    if (res.ok) {
      const { data } = await res.json()
      setPendingTasks(data?.items ?? [])
    }
  }

  const askAI = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!aiQuestion.trim()) return
    setAiLoading(true)
    setAiAnswer(null)
    try {
      const res = await fetch('/api/reports/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: aiQuestion }),
      })
      if (res.ok) {
        const { data } = await res.json()
        setAiAnswer(data)
      }
    } catch {}
    setAiLoading(false)
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300, fontFamily: 'sans-serif', color: '#9ca3af' }}>
      Loading dashboard…
    </div>
  )

  return (
    <div style={{ fontFamily: 'sans-serif' }}>
      {/* Welcome */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, color: '#111827', margin: 0 }}>
          Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'} 👋
        </h1>
        <p style={{ color: '#6b7280', fontSize: 14, marginTop: 4 }}>
          Here's what's happening across your safari business today.
        </p>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16, marginBottom: 32 }}>
        {kpis.map(kpi => (
          <div key={kpi.label} style={{
            background: '#fff', borderRadius: 12, padding: '20px',
            border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}>
            <div style={{ fontSize: 24, marginBottom: 8 }}>{kpi.icon}</div>
            <div style={{ fontSize: 30, fontWeight: 800, color: kpi.color, lineHeight: 1 }}>
              {typeof kpi.value === 'number' ? kpi.value.toLocaleString() : kpi.value}
            </div>
            <div style={{ fontSize: 13, color: '#9ca3af', marginTop: 4 }}>{kpi.label}</div>
          </div>
        ))}
      </div>

      {/* Main grid */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginBottom: 32 }}>
        {/* Recent Bookings */}
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e5e7eb', overflow: 'hidden' }}>
          <div style={{
            padding: '16px 20px', borderBottom: '1px solid #f3f4f6',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, color: '#111827', margin: 0 }}>Recent Bookings</h2>
            <a href="/dashboard/bookings" style={{ fontSize: 13, color: '#10b981', textDecoration: 'none' }}>View all →</a>
          </div>
          {recentBookings.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: '#9ca3af', fontSize: 13 }}>
              No bookings yet. <a href="/dashboard/bookings/new" style={{ color: '#10b981' }}>Create your first →</a>
            </div>
          ) : recentBookings.map(b => (
            <a key={b.id} href={`/dashboard/bookings/${b.id}`} style={{
              display: 'flex', alignItems: 'center', padding: '14px 20px',
              borderBottom: '1px solid #f9fafb', textDecoration: 'none',
              transition: 'background 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
            onMouseLeave={e => (e.currentTarget.style.background = '')}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>{b.reference}</div>
                <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 1 }}>
                  {b.client?.full_name ?? 'No client'} · {b.travel_start ? new Date(b.travel_start).toLocaleDateString('en-KE') : 'No date'}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                <span style={{
                  fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px',
                  padding: '2px 8px', borderRadius: 4,
                  background: STATUS_COLOR[b.status]?.bg ?? '#f3f4f6',
                  color: STATUS_COLOR[b.status]?.text ?? '#374151',
                }}>
                  {b.status}
                </span>
                {b.total_cost && (
                  <span style={{ fontSize: 12, color: '#374151', fontWeight: 600 }}>
                    {new Intl.NumberFormat('en-KE', { style: 'currency', currency: b.currency, minimumFractionDigits: 0 }).format(b.total_cost)}
                  </span>
                )}
              </div>
            </a>
          ))}
        </div>

        {/* Pending Tasks */}
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e5e7eb', overflow: 'hidden' }}>
          <div style={{
            padding: '16px 20px', borderBottom: '1px solid #f3f4f6',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, color: '#111827', margin: 0 }}>My Tasks</h2>
            <a href="/dashboard/tasks" style={{ fontSize: 13, color: '#10b981', textDecoration: 'none' }}>View all →</a>
          </div>
          {pendingTasks.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: '#9ca3af', fontSize: 13 }}>
              No pending tasks 🎉
            </div>
          ) : pendingTasks.map(t => (
            <a key={t.id} href={`/dashboard/tasks/${t.id}`} style={{
              display: 'flex', alignItems: 'flex-start', padding: '14px 20px',
              borderBottom: '1px solid #f9fafb', textDecoration: 'none',
              transition: 'background 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = '#f9fafb')}
            onMouseLeave={e => (e.currentTarget.style.background = '')}
            >
              <div style={{
                width: 6, height: 6, borderRadius: '50%', background: '#f59e0b',
                marginTop: 5, marginRight: 12, flexShrink: 0,
              }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>{t.title}</div>
                <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 1 }}>
                  {t.assigner ? `From: ${t.assigner.full_name}` : ''}
                  {t.client ? ` · Client: ${t.client.full_name}` : ''}
                </div>
              </div>
              {t.due_at && (
                <div style={{
                  fontSize: 11, color: new Date(t.due_at) < new Date() ? '#ef4444' : '#9ca3af',
                  fontWeight: new Date(t.due_at) < new Date() ? 700 : 400, marginLeft: 8,
                }}>
                  {new Date(t.due_at) < new Date() ? '⚠ ' : ''}
                  {new Date(t.due_at).toLocaleDateString('en-KE')}
                </div>
              )}
            </a>
          ))}
        </div>
      </div>

      {/* AI Report Assistant */}
      {(userRole === 'director' || userRole === 'admin') && (
        <div style={{ background: 'linear-gradient(135deg, #064e3b, #065f46)', borderRadius: 16, padding: 28 }}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'flex-start' }}>
            <div style={{ fontSize: 28 }}>🤖</div>
            <div>
              <h2 style={{ color: '#fff', fontSize: 18, fontWeight: 800, margin: 0 }}>AI Business Assistant</h2>
              <p style={{ color: '#6ee7b7', fontSize: 13, margin: '4px 0 0' }}>
                Ask anything about your bookings, revenue, clients, or staff in plain English.
              </p>
            </div>
          </div>

          <form onSubmit={askAI} style={{ display: 'flex', gap: 10 }}>
            <input
              type="text"
              value={aiQuestion}
              onChange={e => setAiQuestion(e.target.value)}
              placeholder="e.g. What was my revenue last month? Which staff has the most bookings?"
              style={{
                flex: 1, padding: '12px 16px', borderRadius: 10, border: 'none',
                fontFamily: 'sans-serif', fontSize: 14, color: '#111827',
                background: 'rgba(255,255,255,0.95)', outline: 'none',
              }}
            />
            <button type="submit" disabled={aiLoading} style={{
              padding: '12px 20px', background: '#10b981', color: '#fff', border: 'none',
              borderRadius: 10, fontFamily: 'sans-serif', fontSize: 14, fontWeight: 700,
              cursor: aiLoading ? 'not-allowed' : 'pointer', opacity: aiLoading ? 0.7 : 1,
              whiteSpace: 'nowrap',
            }}>
              {aiLoading ? 'Thinking…' : 'Ask AI'}
            </button>
          </form>

          {aiAnswer && (
            <div style={{ marginTop: 20, background: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: 20 }}>
              <div style={{ fontSize: 12, color: '#6ee7b7', marginBottom: 8, fontStyle: 'italic' }}>
                "{aiAnswer.question_understood}"
              </div>
              <div style={{ fontSize: 14, color: '#fff', lineHeight: 1.6, marginBottom: 16 }}>
                {aiAnswer.answer}
              </div>
              {aiAnswer.key_metrics?.length > 0 && (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {aiAnswer.key_metrics.map((m, i) => (
                    <div key={i} style={{
                      background: 'rgba(255,255,255,0.1)', borderRadius: 8, padding: '10px 16px', minWidth: 100,
                    }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: '#34d399' }}>
                        {m.value}{m.unit ? ` ${m.unit}` : ''}
                      </div>
                      <div style={{ fontSize: 11, color: '#6ee7b7', marginTop: 2 }}>{m.label}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
