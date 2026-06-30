'use client'
// ============================================================
// SafariSaaS — Owner Platform Dashboard
// Your personal view across ALL tenants
// ============================================================
import { useEffect, useState } from 'react'

interface TenantHealth {
  tenant_id: string; tenant_name: string; plan_tier: string; plan_type: string
  seats_used: number; seat_limit: number | null; is_active: boolean; is_suspended: boolean
  active_users: number; total_bookings: number; open_errors: number; last_activity_at: string | null
  created_at: string
}

interface ErrorLog {
  id: number; tenant_name: string | null; user_email: string | null; severity: string
  message: string; route: string | null; created_at: string; status: string; sentry_id: string | null
}

interface Stats {
  total_tenants: number; active_tenants: number; suspended_tenants: number
  total_users: number; total_bookings: number; open_errors: number
}

type Tab = 'overview' | 'errors' | 'tenants' | 'audit'

const SEVERITY_COLOR: Record<string, string> = {
  debug: '#9ca3af', info: '#3b82f6', warn: '#f59e0b', error: '#ef4444', fatal: '#7c3aed',
}

export default function OwnerDashboard() {
  const [tab, setTab] = useState<Tab>('overview')
  const [tenants, setTenants] = useState<TenantHealth[]>([])
  const [errors, setErrors] = useState<ErrorLog[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorFilter, setErrorFilter] = useState<string>('open')
  const [severityFilter, setSeverityFilter] = useState<string>('')

  useEffect(() => {
    fetchAll()
  }, [])

  useEffect(() => {
    if (tab === 'errors') fetchErrors()
  }, [errorFilter, severityFilter, tab])

  const fetchAll = async () => {
    setLoading(true)
    await Promise.all([fetchHealth(), fetchErrors()])
    setLoading(false)
  }

  const fetchHealth = async () => {
    const res = await fetch('/api/owner/health')
    if (res.ok) {
      const { data } = await res.json()
      setTenants(data.tenants ?? [])
      setStats(data.stats ?? null)
    }
  }

  const fetchErrors = async () => {
    const params = new URLSearchParams({ status: errorFilter, per_page: '50' })
    if (severityFilter) params.set('severity', severityFilter)
    const res = await fetch(`/api/owner/errors?${params}`)
    if (res.ok) {
      const { data } = await res.json()
      setErrors(data.items ?? [])
    }
  }

  const resolveError = async (id: number) => {
    await fetch(`/api/owner/errors/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'resolved' }),
    })
    fetchErrors()
  }

  const suspendTenant = async (id: string, suspend: boolean) => {
    await fetch(`/api/owner/tenants/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_suspended: suspend }),
    })
    fetchHealth()
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 400 }}>
      <div style={{ fontFamily: 'sans-serif', color: '#6b7280', fontSize: 14 }}>Loading platform data…</div>
    </div>
  )

  return (
    <div style={{ fontFamily: 'sans-serif', maxWidth: 1400, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, color: '#111827', margin: 0 }}>Platform Dashboard</h1>
        <p style={{ color: '#6b7280', marginTop: 4, fontSize: 14 }}>
          Full visibility across all companies on SafariSaaS
        </p>
      </div>

      {/* Stats row */}
      {stats && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 16, marginBottom: 32 }}>
          {[
            { label: 'Total Companies', value: stats.total_tenants, color: '#3b82f6', icon: '🏢' },
            { label: 'Active', value: stats.active_tenants, color: '#10b981', icon: '✅' },
            { label: 'Suspended', value: stats.suspended_tenants, color: '#ef4444', icon: '⛔' },
            { label: 'Total Users', value: stats.total_users, color: '#8b5cf6', icon: '👥' },
            { label: 'Total Bookings', value: stats.total_bookings, color: '#f59e0b', icon: '📋' },
            { label: 'Open Errors', value: stats.open_errors, color: '#ef4444', icon: '🔴' },
          ].map(s => (
            <div key={s.label} style={{
              background: '#fff', borderRadius: 12, padding: '20px',
              border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}>
              <div style={{ fontSize: 22, marginBottom: 6 }}>{s.icon}</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: s.color }}>{s.value.toLocaleString()}</div>
              <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>{s.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, borderBottom: '1px solid #e5e7eb' }}>
        {(['overview', 'errors', 'tenants', 'audit'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: '10px 20px', border: 'none', background: 'none', cursor: 'pointer',
              fontFamily: 'sans-serif', fontSize: 14, fontWeight: tab === t ? 700 : 400,
              color: tab === t ? '#10b981' : '#6b7280',
              borderBottom: `2px solid ${tab === t ? '#10b981' : 'transparent'}`,
              marginBottom: -1, transition: 'all 0.15s',
            }}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'errors' && errors.filter(e => e.status === 'open').length > 0 && (
              <span style={{
                marginLeft: 8, background: '#ef4444', color: '#fff',
                borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700,
              }}>
                {errors.filter(e => e.status === 'open').length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Overview tab */}
      {tab === 'overview' && (
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: '#111827', marginBottom: 16 }}>Company Health</h2>
          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e5e7eb', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                  {['Company', 'Plan', 'Users', 'Seats', 'Bookings', 'Errors', 'Last Active', 'Status'].map(h => (
                    <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tenants.map((t, i) => (
                  <tr key={t.tenant_id} style={{ borderBottom: '1px solid #f3f4f6', background: i % 2 === 0 ? '#fff' : '#fafafa' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 600, fontSize: 14, color: '#111827' }}>{t.tenant_name}</td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{
                        background: t.plan_tier === 'agency' ? '#ede9fe' : t.plan_tier === 'professional' ? '#fef3c7' : '#f0fdf4',
                        color: t.plan_tier === 'agency' ? '#7c3aed' : t.plan_tier === 'professional' ? '#d97706' : '#10b981',
                        padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700,
                      }}>
                        {t.plan_tier}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px', fontSize: 14, color: '#374151' }}>{t.active_users}</td>
                    <td style={{ padding: '12px 16px', fontSize: 14, color: '#374151' }}>
                      {t.seats_used}{t.seat_limit ? `/${t.seat_limit}` : ''}
                      {t.seat_limit && t.seats_used / t.seat_limit >= 0.8 && (
                        <span style={{ color: '#f59e0b', marginLeft: 4 }}>⚠</span>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', fontSize: 14, color: '#374151' }}>{t.total_bookings}</td>
                    <td style={{ padding: '12px 16px' }}>
                      {t.open_errors > 0 ? (
                        <span style={{ color: '#ef4444', fontWeight: 700, fontSize: 14 }}>{t.open_errors}</span>
                      ) : (
                        <span style={{ color: '#10b981', fontSize: 14 }}>✓</span>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', fontSize: 12, color: '#9ca3af' }}>
                      {t.last_activity_at ? new Date(t.last_activity_at).toLocaleDateString('en-KE') : 'Never'}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      {t.is_suspended ? (
                        <span style={{ color: '#ef4444', fontSize: 12, fontWeight: 600 }}>Suspended</span>
                      ) : t.is_active ? (
                        <span style={{ color: '#10b981', fontSize: 12, fontWeight: 600 }}>Active</span>
                      ) : (
                        <span style={{ color: '#9ca3af', fontSize: 12 }}>Inactive</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Errors tab */}
      {tab === 'errors' && (
        <div>
          <div style={{ display: 'flex', gap: 12, marginBottom: 20, alignItems: 'center' }}>
            <select
              value={errorFilter}
              onChange={e => setErrorFilter(e.target.value)}
              style={{ padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: 8, fontFamily: 'sans-serif', fontSize: 13 }}
            >
              <option value="open">Open</option>
              <option value="in_progress">In Progress</option>
              <option value="resolved">Resolved</option>
              <option value="all">All</option>
            </select>
            <select
              value={severityFilter}
              onChange={e => setSeverityFilter(e.target.value)}
              style={{ padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: 8, fontFamily: 'sans-serif', fontSize: 13 }}
            >
              <option value="">All severities</option>
              <option value="fatal">Fatal</option>
              <option value="error">Error</option>
              <option value="warn">Warning</option>
              <option value="info">Info</option>
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {errors.length === 0 && (
              <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af', fontSize: 14 }}>
                No {errorFilter} errors 🎉
              </div>
            )}
            {errors.map(e => (
              <div key={e.id} style={{
                background: '#fff', borderRadius: 10, padding: '16px 20px',
                border: `1px solid ${e.severity === 'fatal' ? '#fecaca' : '#e5e7eb'}`,
                borderLeft: `4px solid ${SEVERITY_COLOR[e.severity] ?? '#e5e7eb'}`,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{
                        background: SEVERITY_COLOR[e.severity] + '20',
                        color: SEVERITY_COLOR[e.severity],
                        padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                      }}>
                        {e.severity}
                      </span>
                      <span style={{ fontSize: 12, color: '#9ca3af' }}>
                        {new Date(e.created_at).toLocaleString('en-KE')}
                      </span>
                      {e.tenant_name && (
                        <span style={{ fontSize: 12, color: '#6b7280', background: '#f3f4f6', padding: '2px 8px', borderRadius: 4 }}>
                          {e.tenant_name}
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 14, color: '#111827', marginBottom: 4 }}>{e.message}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af' }}>
                      {e.route && <span>{e.route}</span>}
                      {e.user_email && <span> · {e.user_email}</span>}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginLeft: 16 }}>
                    {e.sentry_id && (
                      <a
                        href={`https://sentry.io/issues/${e.sentry_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ padding: '6px 12px', background: '#f3f4f6', borderRadius: 6, fontSize: 12, color: '#374151', textDecoration: 'none', fontWeight: 600 }}
                      >
                        Sentry ↗
                      </a>
                    )}
                    {e.status === 'open' && (
                      <button
                        onClick={() => resolveError(e.id)}
                        style={{ padding: '6px 12px', background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tenants tab */}
      {tab === 'tenants' && (
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: '#111827', marginBottom: 16 }}>All Companies</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
            {tenants.map(t => (
              <div key={t.tenant_id} style={{
                background: '#fff', borderRadius: 12, padding: 20,
                border: `1px solid ${t.is_suspended ? '#fecaca' : '#e5e7eb'}`,
                boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15, color: '#111827' }}>{t.tenant_name}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>
                      Joined {new Date(t.created_at).toLocaleDateString('en-KE')}
                    </div>
                  </div>
                  <span style={{
                    background: t.plan_tier === 'agency' ? '#ede9fe' : t.plan_tier === 'professional' ? '#fef3c7' : '#f0fdf4',
                    color: t.plan_tier === 'agency' ? '#7c3aed' : t.plan_tier === 'professional' ? '#d97706' : '#10b981',
                    padding: '4px 12px', borderRadius: 20, fontSize: 12, fontWeight: 700,
                    height: 'fit-content',
                  }}>
                    {t.plan_tier}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
                  {[
                    { label: 'Users', value: t.active_users },
                    { label: 'Bookings', value: t.total_bookings },
                    { label: 'Seats', value: `${t.seats_used}${t.seat_limit ? `/${t.seat_limit}` : ''}` },
                    { label: 'Open Errors', value: t.open_errors },
                  ].map(m => (
                    <div key={m.label} style={{ background: '#f9fafb', borderRadius: 8, padding: '10px 12px' }}>
                      <div style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>{m.value}</div>
                      <div style={{ fontSize: 11, color: '#9ca3af' }}>{m.label}</div>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => suspendTenant(t.tenant_id, !t.is_suspended)}
                  style={{
                    width: '100%', padding: '8px', border: '1px solid #e5e7eb', borderRadius: 8,
                    background: t.is_suspended ? '#10b981' : '#fff',
                    color: t.is_suspended ? '#fff' : '#ef4444',
                    fontFamily: 'sans-serif', fontSize: 13, cursor: 'pointer', fontWeight: 600,
                  }}
                >
                  {t.is_suspended ? 'Reactivate Company' : 'Suspend Company'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
