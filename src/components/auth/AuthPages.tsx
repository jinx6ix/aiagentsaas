'use client'
// ============================================================
// SafariSaaS — Auth Pages
// Login, Company Registration, Self-Register with code
// ============================================================
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { getBrowserSupabase } from '@/lib/supabase/client'

// ── Shared styles ─────────────────────────────────────────────
const card: React.CSSProperties = {
  background: '#fff', borderRadius: 16, padding: '40px',
  border: '1px solid #e5e7eb', boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
  width: '100%', maxWidth: 440,
}
const label: React.CSSProperties = {
  display: 'block', fontFamily: 'sans-serif', fontSize: 13,
  fontWeight: 600, color: '#374151', marginBottom: 6,
}
const input: React.CSSProperties = {
  width: '100%', padding: '10px 14px', border: '1px solid #d1d5db',
  borderRadius: 8, fontFamily: 'sans-serif', fontSize: 14, color: '#111827',
  outline: 'none', boxSizing: 'border-box', background: '#fff',
}
const btn: React.CSSProperties = {
  width: '100%', padding: '12px', background: '#10b981', color: '#fff',
  border: 'none', borderRadius: 10, fontFamily: 'sans-serif', fontSize: 15,
  fontWeight: 700, cursor: 'pointer', marginTop: 8, transition: 'opacity 0.15s',
}
const errBox: React.CSSProperties = {
  background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8,
  padding: '10px 14px', fontFamily: 'sans-serif', fontSize: 13, color: '#dc2626', marginBottom: 16,
}
const successBox: React.CSSProperties = {
  background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8,
  padding: '10px 14px', fontFamily: 'sans-serif', fontSize: 13, color: '#16a34a', marginBottom: 16,
}
const fieldGroup = (label_text: string, children: React.ReactNode) => (
  <div style={{ marginBottom: 16 }}>
    <label style={label}>{label_text}</label>
    {children}
  </div>
)

function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      minHeight: '100vh', background: 'linear-gradient(135deg, #064e3b 0%, #065f46 50%, #047857 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
    }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>🦁</div>
          <div style={{ fontFamily: 'sans-serif', fontWeight: 900, fontSize: 28, color: '#fff', letterSpacing: '-1px' }}>
            SafariSaaS
          </div>
          <div style={{ fontFamily: 'sans-serif', fontSize: 14, color: '#6ee7b7', marginTop: 4 }}>
            Safari Tour Management Platform
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}

// ── LOGIN PAGE ────────────────────────────────────────────────
export function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'login' | 'forgot'>('login')
  const [sent, setSent] = useState(false)

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    const supabase = getBrowserSupabase()
    const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
    if (authError) {
      setError(authError.message === 'Invalid login credentials'
        ? 'Incorrect email or password. Please try again.'
        : authError.message)
      setLoading(false)
      return
    }
    // Check if owner
    if (email === process.env.NEXT_PUBLIC_OWNER_EMAIL) {
      router.push('/owner')
    } else {
      router.push('/dashboard')
    }
  }

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    const supabase = getBrowserSupabase()
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset-password`,
    })
    setSent(true)
    setLoading(false)
  }

  return (
    <Layout>
      <div style={card}>
        <h2 style={{ fontFamily: 'sans-serif', fontSize: 22, fontWeight: 800, color: '#111827', margin: '0 0 4px' }}>
          {mode === 'login' ? 'Welcome back' : 'Reset password'}
        </h2>
        <p style={{ fontFamily: 'sans-serif', fontSize: 14, color: '#6b7280', marginBottom: 24 }}>
          {mode === 'login' ? 'Sign in to your dashboard' : 'Enter your email to receive a reset link'}
        </p>

        {error && <div style={errBox}>{error}</div>}
        {sent && <div style={successBox}>Reset link sent! Check your email.</div>}

        <form onSubmit={mode === 'login' ? handleLogin : handleForgot}>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>Email address</label>
            <input style={input} type="email" value={email}
              onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required />
          </div>
          {mode === 'login' && (
            <div style={{ marginBottom: 16 }}>
              <label style={label}>Password</label>
              <input style={input} type="password" value={password}
                onChange={e => setPassword(e.target.value)} placeholder="••••••••" required />
            </div>
          )}
          <button type="submit" style={{ ...btn, opacity: loading ? 0.7 : 1 }} disabled={loading}>
            {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Send reset link'}
          </button>
        </form>

        <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 10, textAlign: 'center' }}>
          <button
            onClick={() => { setMode(mode === 'login' ? 'forgot' : 'login'); setError(''); setSent(false) }}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'sans-serif', fontSize: 13, color: '#10b981' }}
          >
            {mode === 'login' ? 'Forgot password?' : '← Back to login'}
          </button>
          {mode === 'login' && (
            <>
              <span style={{ fontFamily: 'sans-serif', fontSize: 13, color: '#9ca3af' }}>or</span>
              <a href="/auth/register" style={{ fontFamily: 'sans-serif', fontSize: 13, color: '#10b981', textDecoration: 'none' }}>
                Register your company
              </a>
              <a href="/auth/join" style={{ fontFamily: 'sans-serif', fontSize: 13, color: '#6b7280', textDecoration: 'none' }}>
                Join an existing company
              </a>
            </>
          )}
        </div>
      </div>
    </Layout>
  )
}

// ── COMPANY REGISTRATION ──────────────────────────────────────
export function RegisterCompanyPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [step, setStep] = useState<1 | 2>(1)
  const [form, setForm] = useState({
    company_name: '', email: '', phone: '', country: 'KE',
    plan_type: 'flat_rate', plan_tier: 'starter',
    director_name: '', director_email: '', director_password: '',
    director_whatsapp: '',
  })

  const update = (k: string, v: string) => setForm(prev => ({ ...prev, [k]: v }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/tenants/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!data.success) throw new Error(data.error?.message ?? 'Registration failed')
      router.push('/dashboard')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const planTypes = [
    { value: 'flat_rate', label: 'Flat Rate', desc: 'One monthly price, unlimited users' },
    { value: 'per_seat', label: 'Per Seat', desc: 'Pay per active user' },
    { value: 'usage_based', label: 'Usage Based', desc: 'Pay per booking volume' },
    { value: 'freemium', label: 'Freemium', desc: 'Free tier with paid upgrades' },
  ]

  return (
    <Layout>
      <div style={{ ...card, maxWidth: 520 }}>
        <h2 style={{ fontFamily: 'sans-serif', fontSize: 22, fontWeight: 800, color: '#111827', margin: '0 0 4px' }}>
          Register your company
        </h2>
        <p style={{ fontFamily: 'sans-serif', fontSize: 14, color: '#6b7280', marginBottom: 24 }}>
          Set up SafariSaaS for your safari company
        </p>

        {/* Step indicator */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 28 }}>
          {[1, 2].map(s => (
            <div key={s} style={{
              flex: 1, height: 4, borderRadius: 2,
              background: s <= step ? '#10b981' : '#e5e7eb',
              transition: 'background 0.3s',
            }} />
          ))}
        </div>

        {error && <div style={errBox}>{error}</div>}

        <form onSubmit={step === 1 ? (e) => { e.preventDefault(); setStep(2) } : handleSubmit}>
          {step === 1 && (
            <>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>Company name *</label>
                <input style={input} type="text" value={form.company_name}
                  onChange={e => update('company_name', e.target.value)}
                  placeholder="Savanna Tours Ltd" required />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>Company email *</label>
                <input style={input} type="email" value={form.email}
                  onChange={e => update('email', e.target.value)}
                  placeholder="info@savannatours.co.ke" required />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>Phone number</label>
                <input style={input} type="tel" value={form.phone}
                  onChange={e => update('phone', e.target.value)}
                  placeholder="+254 712 345 678" />
              </div>
              <div style={{ marginBottom: 20 }}>
                <label style={label}>Billing model *</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {planTypes.map(p => (
                    <div
                      key={p.value}
                      onClick={() => update('plan_type', p.value)}
                      style={{
                        padding: '12px', border: `2px solid ${form.plan_type === p.value ? '#10b981' : '#e5e7eb'}`,
                        borderRadius: 8, cursor: 'pointer', background: form.plan_type === p.value ? '#f0fdf4' : '#fff',
                        transition: 'all 0.15s',
                      }}
                    >
                      <div style={{ fontFamily: 'sans-serif', fontSize: 13, fontWeight: 700, color: '#111827' }}>{p.label}</div>
                      <div style={{ fontFamily: 'sans-serif', fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{p.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
              <button type="submit" style={btn}>Continue →</button>
            </>
          )}

          {step === 2 && (
            <>
              <p style={{ fontFamily: 'sans-serif', fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
                Create your director account. This will be the primary admin for your company.
              </p>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>Your full name *</label>
                <input style={input} type="text" value={form.director_name}
                  onChange={e => update('director_name', e.target.value)}
                  placeholder="John Kamau" required />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>Your email *</label>
                <input style={input} type="email" value={form.director_email}
                  onChange={e => update('director_email', e.target.value)}
                  placeholder="john@savannatours.co.ke" required />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={label}>WhatsApp number * (for task notifications)</label>
                <input style={input} type="tel" value={form.director_whatsapp}
                  onChange={e => update('director_whatsapp', e.target.value)}
                  placeholder="+254 712 345 678" required />
              </div>
              <div style={{ marginBottom: 20 }}>
                <label style={label}>Password *</label>
                <input style={input} type="password" value={form.director_password}
                  onChange={e => update('director_password', e.target.value)}
                  placeholder="Min 8 characters" minLength={8} required />
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" onClick={() => setStep(1)}
                  style={{ ...btn, background: '#f3f4f6', color: '#374151', flex: 1 }}>
                  ← Back
                </button>
                <button type="submit" style={{ ...btn, flex: 2, opacity: loading ? 0.7 : 1 }} disabled={loading}>
                  {loading ? 'Creating…' : 'Create company'}
                </button>
              </div>
            </>
          )}
        </form>

        <p style={{ fontFamily: 'sans-serif', fontSize: 12, color: '#9ca3af', textAlign: 'center', marginTop: 20 }}>
          Already have an account?{' '}
          <a href="/auth/login" style={{ color: '#10b981', textDecoration: 'none' }}>Sign in</a>
        </p>
      </div>
    </Layout>
  )
}

// ── SELF-REGISTER WITH COMPANY CODE ───────────────────────────
export function JoinCompanyPage() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [form, setForm] = useState({
    company_code: '', full_name: '', email: '',
    whatsapp_number: '', password: '', role_requested: 'user',
  })

  const update = (k: string, v: string) => setForm(prev => ({ ...prev, [k]: v }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/users/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!data.success) throw new Error(data.error?.message ?? 'Registration failed')
      setSuccess(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  if (success) return (
    <Layout>
      <div style={card}>
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>✅</div>
          <h2 style={{ fontFamily: 'sans-serif', fontSize: 22, fontWeight: 800, color: '#111827', marginBottom: 8 }}>
            Registration submitted!
          </h2>
          <p style={{ fontFamily: 'sans-serif', fontSize: 14, color: '#6b7280', lineHeight: 1.6 }}>
            Your account is pending approval from your company admin or director.
            You will receive an email and WhatsApp notification once approved.
          </p>
        </div>
      </div>
    </Layout>
  )

  return (
    <Layout>
      <div style={card}>
        <h2 style={{ fontFamily: 'sans-serif', fontSize: 22, fontWeight: 800, color: '#111827', margin: '0 0 4px' }}>
          Join your company
        </h2>
        <p style={{ fontFamily: 'sans-serif', fontSize: 14, color: '#6b7280', marginBottom: 24 }}>
          Enter the company code given to you by your admin
        </p>

        {error && <div style={errBox}>{error}</div>}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>Company code *</label>
            <input style={{ ...input, fontFamily: 'monospace', letterSpacing: '3px', textTransform: 'uppercase' }}
              type="text" value={form.company_code}
              onChange={e => update('company_code', e.target.value.toUpperCase())}
              placeholder="ABCD1234" maxLength={12} required />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>Full name *</label>
            <input style={input} type="text" value={form.full_name}
              onChange={e => update('full_name', e.target.value)} placeholder="Jane Wambui" required />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>Email *</label>
            <input style={input} type="email" value={form.email}
              onChange={e => update('email', e.target.value)} placeholder="jane@company.co.ke" required />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>WhatsApp number * (for task notifications)</label>
            <input style={input} type="tel" value={form.whatsapp_number}
              onChange={e => update('whatsapp_number', e.target.value)} placeholder="+254 712 345 678" required />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={label}>Password *</label>
            <input style={input} type="password" value={form.password}
              onChange={e => update('password', e.target.value)} placeholder="Min 8 characters" minLength={8} required />
          </div>
          <div style={{ marginBottom: 20 }}>
            <label style={label}>Role requested</label>
            <select style={{ ...input }}
              value={form.role_requested} onChange={e => update('role_requested', e.target.value)}>
              <option value="user">User (standard)</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <button type="submit" style={{ ...btn, opacity: loading ? 0.7 : 1 }} disabled={loading}>
            {loading ? 'Submitting…' : 'Request access'}
          </button>
        </form>

        <p style={{ fontFamily: 'sans-serif', fontSize: 12, color: '#9ca3af', textAlign: 'center', marginTop: 20 }}>
          <a href="/auth/login" style={{ color: '#10b981', textDecoration: 'none' }}>← Back to login</a>
        </p>
      </div>
    </Layout>
  )
}
