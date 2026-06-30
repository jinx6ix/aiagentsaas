'use client'
// ============================================================
// SafariSaaS — Director Monitoring Panel
// Real-time activity feed, idle detection, fake data flags
// ============================================================
import { useEffect, useState } from 'react'
import { getBrowserSupabase } from '@/lib/supabase/client'

interface ActivityItem {
  id: number; action: string; table_name: string; user_email: string | null
  user_role: string | null; diff: Record<string, unknown> | null; created_at: string
  user: { id: string; full_name: string; role: string } | null
}

interface IdleUser {
  id: string; full_name: string; role: string; email: string
  logged_in_at: string; idle_minutes: number; idle_status: 'active' | 'yellow' | 'red'
}

interface DataFlag {
  id: string; flag_type: string; table_name: string; record_id: string
  details: Record<string, unknown>; status: string; created_at: string
  user: { id: string; full_name: string; email: string } | null
}

type Tab = 'activity' | 'idle' | 'flags'

const IDLE_COLOR = { active: '#10b981', yellow: '#f59e0b', red: '#ef4444' }
const ACTION_COLOR: Record<string, string> = {
  insert: '#10b981', update: '#3b82f6', delete: '#ef4444',
  login: '#8b5cf6', logout: '#9ca3af', restore: '#f59e0b',
}

export default function MonitoringPanel() {
  const [tab, setTab] = useState<Tab>('activity')
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [idle, setIdle] = useState<IdleUser[]>([])
  const [flags, setFlags] = useState<DataFlag[]>([])
  const [loading, setLoading] = useState(true)
  const [userFilter, setUserFilter] = useState('')

  useEffect(() => { fetchAll() }, [])

  useEffect(() => {
    // Subscribe to realtime audit log
    const supabase = getBrowserSupabase()
    const channel = supabase
      .channel('audit_realtime')
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'audit_logs',
      }, (payload) => {
        setActivity(prev => [payload.new as ActivityItem, ...prev].slice(0, 100))
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [])

  // Refresh idle every 60 seconds
  useEffect(() => {
    const interval = setInterval(fetchIdle, 60000)
    return () => clearInterval(interval)
  }, [])

  const fetchAll = async () => {
    setLoading(true)
    await Promise.all([fetchActivity(), fetchIdle(), fetchFlags()])
    setLoading(false)
  }

  const fetchActivity = async () => {
    const res = await fetch('/api/monitoring/activity?per_page=100')
    if (res.ok) { const { data } = await res.json(); setActivity(data.items ?? []) }
  }

  const fetchIdle = async () => {
    const res = await fetch('/api/monitoring/idle')
    if (res.ok) { const { data } = await res.json(); setIdle(data ?? []) }
  }

  const fetchFlags = async () => {
    const res = await fetch('/api/monitoring/flags?status=open')
    if (res.ok) { const { data } = await res.json(); setFlags(data ?? []) }
  }

  const dismissFlag = async (id: string) => {
    await fetch(`/api/monitoring/flags/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'dismissed', review_note: 'Dismissed by director' }),
    })
    setFlags(prev => prev.filter(f => f.id !== id))
  }

  const escalateFlag = async (id: string) => {
    await fetch(`/api/monitoring/flags/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'escalated', review_note: 'Escalated for review' }),
    })
    setFlags(prev => prev.filter(f => f.id !== id))
  }

  const filteredActivity = userFilter
    ? activity.filter(a => a.user?.full_name?.toLowerCase().includes(userFilter.toLowerCase()) || a.user_email?.includes(userFilter))
    : activity

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300, fontFamily: 'sans-serif', color: '#9ca3af' }}>
      Loading monitoring data…
    </div>
  )

  return (
    <div style={{ fontFamily: 'sans-serif', maxWidth: 1200 }}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, color: '#111827', margin: 0 }}>Staff Monitoring</h1>
        <p style={{ color: '#6b7280', fontSize: 14, marginTop: 4 }}>
          Real-time activity, idleness detection, and data quality flags
        </p>
      </div>

      {/* Summary badges */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '12px 20px' }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: '#10b981' }}>
            {idle.filter(u => u.idle_status === 'active').length}
          </span>
          <span style={{ fontSize: 13, color: '#6b7280', marginLeft: 8 }}>Active now</span>
        </div>
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '12px 20px' }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: '#f59e0b' }}>
            {idle.filter(u => u.idle_status === 'yellow').length}
          </span>
          <span style={{ fontSize: 13, color: '#6b7280', marginLeft: 8 }}>Possibly idle</span>
        </div>
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '12px 20px' }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: '#ef4444' }}>
            {idle.filter(u => u.idle_status === 'red').length}
          </span>
          <span style={{ fontSize: 13, color: '#6b7280', marginLeft: 8 }}>Flagged idle</span>
        </div>
        <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '12px 20px' }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: '#ea580c' }}>{flags.length}</span>
          <span style={{ fontSize: 13, color: '#6b7280', marginLeft: 8 }}>Open data flags</span>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid #e5e7eb', marginBottom: 24 }}>
        {([
          { key: 'activity', label: 'Live Activity', count: filteredActivity.length },
          { key: 'idle', label: 'Idle Tracking', count: idle.filter(u => u.idle_status !== 'active').length },
          { key: 'flags', label: 'Data Flags', count: flags.length },
        ] as { key: Tab; label: string; count: number }[]).map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            style={{
              padding: '10px 20px', border: 'none', background: 'none', cursor: 'pointer',
              fontSize: 14, fontWeight: tab === t.key ? 700 : 400,
              color: tab === t.key ? '#10b981' : '#6b7280',
              borderBottom: `2px solid ${tab === t.key ? '#10b981' : 'transparent'}`,
              marginBottom: -1,
            }}
          >
            {t.label}
            {t.count > 0 && (
              <span style={{
                marginLeft: 8, background: tab === t.key ? '#10b981' : '#e5e7eb',
                color: tab === t.key ? '#fff' : '#374151',
                borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700,
              }}>
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Activity tab */}
      {tab === 'activity' && (
        <div>
          <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
            <input
              type="text"
              placeholder="Filter by name or email…"
              value={userFilter}
              onChange={e => setUserFilter(e.target.value)}
              style={{
                padding: '8px 14px', border: '1px solid #e5e7eb', borderRadius: 8,
                fontFamily: 'sans-serif', fontSize: 13, width: 260,
              }}
            />
            <button onClick={fetchActivity} style={{
              padding: '8px 16px', background: '#f3f4f6', border: '1px solid #e5e7eb',
              borderRadius: 8, cursor: 'pointer', fontSize: 13,
            }}>
              Refresh
            </button>
          </div>

          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e5e7eb', overflow: 'hidden' }}>
            <div style={{ maxHeight: 600, overflowY: 'auto' }}>
              {filteredActivity.map((item, i) => (
                <div key={item.id} style={{
                  display: 'flex', alignItems: 'center', gap: 16, padding: '12px 20px',
                  borderBottom: '1px solid #f3f4f6', background: i % 2 === 0 ? '#fff' : '#fafafa',
                }}>
                  <div style={{
                    width: 32, height: 32, borderRadius: '50%',
                    background: ACTION_COLOR[item.action] + '20',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    flexShrink: 0,
                  }}>
                    <span style={{ fontSize: 14, color: ACTION_COLOR[item.action] }}>
                      {item.action === 'insert' ? '✚' : item.action === 'update' ? '✎' : item.action === 'delete' ? '✕' : '→'}
                    </span>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, color: '#111827', fontWeight: 500 }}>
                      <strong>{item.user?.full_name ?? item.user_email ?? 'System'}</strong>
                      {' '}
                      <span style={{ color: ACTION_COLOR[item.action] }}>{item.action}</span>
                      {' '}
                      <span style={{ color: '#6b7280' }}>{item.table_name}</span>
                    </div>
                    {item.diff && Object.keys(item.diff).length > 0 && (
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>
                        Changed: {Object.keys(item.diff).join(', ')}
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: '#9ca3af', flexShrink: 0 }}>
                    {new Date(item.created_at).toLocaleTimeString('en-KE')}
                  </div>
                  <span style={{
                    fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px',
                    color: item.user_role === 'director' ? '#7c3aed' : item.user_role === 'admin' ? '#3b82f6' : '#10b981',
                    background: item.user_role === 'director' ? '#ede9fe' : item.user_role === 'admin' ? '#eff6ff' : '#f0fdf4',
                    padding: '2px 8px', borderRadius: 4, flexShrink: 0,
                  }}>
                    {item.user_role ?? '?'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Idle tab */}
      {tab === 'idle' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
            {idle.map(u => (
              <div key={u.id} style={{
                background: '#fff', borderRadius: 10, padding: '16px 20px',
                border: `1px solid ${u.idle_status === 'red' ? '#fecaca' : u.idle_status === 'yellow' ? '#fde68a' : '#e5e7eb'}`,
                borderLeft: `4px solid ${IDLE_COLOR[u.idle_status]}`,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>{u.full_name}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>{u.email}</div>
                    <div style={{ fontSize: 12, color: '#6b7280', marginTop: 6 }}>
                      Logged in: {new Date(u.logged_in_at).toLocaleTimeString('en-KE')}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{
                      fontSize: 24, fontWeight: 800, color: IDLE_COLOR[u.idle_status],
                    }}>
                      {Math.round(u.idle_minutes)}m
                    </div>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>idle</div>
                  </div>
                </div>
                <div style={{
                  marginTop: 10, padding: '4px 10px', borderRadius: 20,
                  background: IDLE_COLOR[u.idle_status] + '15',
                  color: IDLE_COLOR[u.idle_status],
                  fontSize: 11, fontWeight: 700, display: 'inline-block',
                }}>
                  {u.idle_status === 'active' ? '● Active' : u.idle_status === 'yellow' ? '⚠ Possibly idle' : '🔴 Flagged idle'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Flags tab */}
      {tab === 'flags' && (
        <div>
          {flags.length === 0 && (
            <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af', fontSize: 14 }}>
              No open data flags 🎉
            </div>
          )}
          {flags.map(f => (
            <div key={f.id} style={{
              background: '#fff', borderRadius: 10, padding: '16px 20px', marginBottom: 10,
              border: '1px solid #fed7aa', borderLeft: '4px solid #f59e0b',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                    <span style={{
                      background: '#fff7ed', color: '#ea580c', padding: '2px 10px',
                      borderRadius: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                    }}>
                      {f.flag_type.replace('_', ' ')}
                    </span>
                    <span style={{ fontSize: 12, color: '#9ca3af' }}>{f.table_name}</span>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#111827', marginBottom: 4 }}>
                    {f.user?.full_name} — {f.user?.email}
                  </div>
                  <div style={{ fontSize: 12, color: '#6b7280' }}>
                    {Object.entries(f.details).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                  </div>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    {new Date(f.created_at).toLocaleString('en-KE')}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => dismissFlag(f.id)}
                    style={{ padding: '6px 14px', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}
                  >
                    Dismiss
                  </button>
                  <button
                    onClick={() => escalateFlag(f.id)}
                    style={{ padding: '6px 14px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
                  >
                    Escalate
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
