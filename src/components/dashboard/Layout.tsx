'use client'
// ============================================================
// SafariSaaS — Dashboard Layout
// Includes: role-gated nav, notification bell, heartbeat
// ============================================================
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { getBrowserSupabase } from '@/lib/supabase/client'
import { useHeartbeat } from '@/hooks/useHeartbeat'
import type { User, UserRole } from '@/types'

interface NavItem {
  label: string
  href: string
  icon: string
  roles: UserRole[]
}

const NAV: NavItem[] = [
  { label: 'Dashboard',   href: '/dashboard',                   icon: '⊞',  roles: ['director', 'admin', 'user'] },
  { label: 'Bookings',    href: '/dashboard/bookings',          icon: '📋', roles: ['director', 'admin', 'user'] },
  { label: 'Clients',     href: '/dashboard/clients',           icon: '👤', roles: ['director', 'admin', 'user'] },
  { label: 'Itineraries', href: '/dashboard/itineraries',       icon: '🗺️', roles: ['director', 'admin', 'user'] },
  { label: 'Costing',     href: '/dashboard/costing',           icon: '💰', roles: ['director', 'admin', 'user'] },
  { label: 'Invoices',    href: '/dashboard/invoices',          icon: '📄', roles: ['director', 'admin', 'user'] },
  { label: 'Tasks',       href: '/dashboard/tasks',             icon: '✅', roles: ['director', 'admin', 'user'] },
  { label: 'Vehicles',    href: '/dashboard/vehicles',          icon: '🚙', roles: ['director', 'admin'] },
  { label: 'Guides',      href: '/dashboard/guides',            icon: '🧭', roles: ['director', 'admin'] },
  { label: 'Reports',     href: '/dashboard/reports',           icon: '📊', roles: ['director', 'admin'] },
  { label: 'Monitoring',  href: '/dashboard/monitoring',        icon: '👁️', roles: ['director', 'admin'] },
  { label: 'Team',        href: '/dashboard/users',             icon: '👥', roles: ['director', 'admin'] },
  { label: 'Settings',    href: '/dashboard/settings',          icon: '⚙️', roles: ['director'] },
]

function NotificationBell({ userId }: { userId: string }) {
  const [count, setCount] = useState(0)
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<Array<{
    id: string; title: string; body: string; read_at: string | null; created_at: string; type: string
  }>>([])

  useEffect(() => {
    const supabase = getBrowserSupabase()

    const fetchNotifs = async () => {
      const { data } = await supabase
        .from('notifications')
        .select('id, title, body, read_at, created_at, type')
        .eq('recipient_id', userId)
        .order('created_at', { ascending: false })
        .limit(20)
      if (data) {
        setNotifications(data)
        setCount(data.filter(n => !n.read_at).length)
      }
    }

    fetchNotifs()

    // Realtime subscription
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `recipient_id=eq.${userId}`,
      }, () => { fetchNotifs() })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [userId])

  const markRead = async (id: string) => {
    const supabase = getBrowserSupabase()
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id)
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
    setCount(prev => Math.max(0, prev - 1))
  }

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(!open)}
        style={{
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: '20px', position: 'relative', padding: '8px',
        }}
        aria-label="Notifications"
      >
        🔔
        {count > 0 && (
          <span style={{
            position: 'absolute', top: 2, right: 2,
            background: '#ef4444', color: '#fff', borderRadius: '50%',
            width: 18, height: 18, fontSize: 11, fontWeight: 700,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'sans-serif',
          }}>
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      {open && (
        <div style={{
          position: 'absolute', right: 0, top: '100%', width: 360,
          background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12,
          boxShadow: '0 8px 32px rgba(0,0,0,0.12)', zIndex: 1000, overflow: 'hidden',
        }}>
          <div style={{
            padding: '16px 20px', borderBottom: '1px solid #f3f4f6',
            fontFamily: 'sans-serif', fontWeight: 700, fontSize: 14, color: '#111827',
          }}>
            Notifications {count > 0 && <span style={{ color: '#ef4444' }}>({count} unread)</span>}
          </div>
          <div style={{ maxHeight: 400, overflowY: 'auto' }}>
            {notifications.length === 0 && (
              <div style={{ padding: 24, textAlign: 'center', color: '#9ca3af', fontFamily: 'sans-serif', fontSize: 13 }}>
                No notifications yet
              </div>
            )}
            {notifications.map(n => (
              <div
                key={n.id}
                onClick={() => markRead(n.id)}
                style={{
                  padding: '14px 20px', borderBottom: '1px solid #f9fafb',
                  background: n.read_at ? '#fff' : '#f0fdf4', cursor: 'pointer',
                  transition: 'background 0.15s',
                }}
              >
                <div style={{ fontFamily: 'sans-serif', fontWeight: 600, fontSize: 13, color: '#111827', marginBottom: 3 }}>
                  {n.title}
                </div>
                <div style={{ fontFamily: 'sans-serif', fontSize: 12, color: '#6b7280', marginBottom: 4 }}>
                  {n.body}
                </div>
                <div style={{ fontFamily: 'sans-serif', fontSize: 11, color: '#9ca3af' }}>
                  {new Date(n.created_at).toLocaleString('en-KE')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function DashboardLayout({
  children,
  user,
}: {
  children: ReactNode
  user: User
}) {
  const pathname = usePathname()
  const router = useRouter()
  useHeartbeat()

  const visibleNav = NAV.filter(item => item.roles.includes(user.role))

  const handleLogout = async () => {
    const supabase = getBrowserSupabase()
    await supabase.auth.signOut()
    router.push('/auth/login')
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f9fafb' }}>
      {/* Sidebar */}
      <aside style={{
        width: 240, background: '#111827', color: '#fff',
        display: 'flex', flexDirection: 'column', flexShrink: 0,
        position: 'fixed', top: 0, bottom: 0, left: 0, zIndex: 50,
      }}>
        {/* Logo */}
        <div style={{
          padding: '24px 20px', borderBottom: '1px solid #1f2937',
          fontFamily: 'sans-serif',
        }}>
          <div style={{ fontWeight: 800, fontSize: 18, color: '#10b981', letterSpacing: '-0.5px' }}>
            SafariSaaS
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
            {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
          </div>
        </div>

        {/* Nav items */}
        <nav style={{ flex: 1, overflowY: 'auto', padding: '12px 0' }}>
          {visibleNav.map(item => {
            const active = pathname === item.href || pathname.startsWith(item.href + '/')
            return (
              <Link
                key={item.href}
                href={item.href}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: '10px 20px', textDecoration: 'none',
                  color: active ? '#10b981' : '#9ca3af',
                  background: active ? '#1f2937' : 'transparent',
                  fontFamily: 'sans-serif', fontSize: 14, fontWeight: active ? 600 : 400,
                  transition: 'all 0.15s', borderRight: active ? '3px solid #10b981' : '3px solid transparent',
                }}
              >
                <span style={{ fontSize: 16, width: 20, textAlign: 'center' }}>{item.icon}</span>
                {item.label}
              </Link>
            )
          })}
        </nav>

        {/* User info + logout */}
        <div style={{
          padding: '16px 20px', borderTop: '1px solid #1f2937',
          fontFamily: 'sans-serif',
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e5e7eb', marginBottom: 2 }}>
            {user.full_name}
          </div>
          <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 12 }}>
            {user.email}
          </div>
          <button
            onClick={handleLogout}
            style={{
              width: '100%', padding: '8px', background: '#1f2937',
              color: '#9ca3af', border: '1px solid #374151', borderRadius: 6,
              fontFamily: 'sans-serif', fontSize: 12, cursor: 'pointer',
            }}
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div style={{ flex: 1, marginLeft: 240, display: 'flex', flexDirection: 'column' }}>
        {/* Top bar */}
        <header style={{
          height: 64, background: '#fff', borderBottom: '1px solid #e5e7eb',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '0 32px', position: 'sticky', top: 0, zIndex: 40,
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        }}>
          <div style={{
            fontFamily: 'sans-serif', fontSize: 14, color: '#6b7280',
          }}>
            {new Date().toLocaleDateString('en-KE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <NotificationBell userId={user.id} />
            <div style={{
              width: 36, height: 36, borderRadius: '50%', background: '#10b981',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontFamily: 'sans-serif', fontWeight: 700, fontSize: 14, color: '#fff',
            }}>
              {user.full_name.charAt(0).toUpperCase()}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main style={{ flex: 1, padding: 32 }}>
          {children}
        </main>
      </div>
    </div>
  )
}
