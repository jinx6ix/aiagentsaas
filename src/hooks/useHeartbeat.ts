// ============================================================
// SafariSaaS — useHeartbeat hook
// Call this once in the root dashboard layout
// Pings /api/heartbeat every 60s while the tab is visible
// Stops on tab hidden, page unload, or logout
// ============================================================
'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

const INTERVAL_MS = 60_000  // 60 seconds

export function useHeartbeat() {
  const pathname = usePathname()
  const intervalRef = useRef<NodeJS.Timeout | null>(null)
  const isVisibleRef = useRef<boolean>(true)

  const ping = async () => {
    if (!isVisibleRef.current) return
    try {
      await fetch(`/api/heartbeat?route=${encodeURIComponent(pathname)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    } catch {
      // Silently fail — never crash the UI on heartbeat failure
    }
  }

  useEffect(() => {
    // Visibility change handler
    const handleVisibilityChange = () => {
      isVisibleRef.current = document.visibilityState === 'visible'
      if (isVisibleRef.current) {
        // Tab became visible — ping immediately
        ping()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    // Start interval
    ping() // immediate first ping
    intervalRef.current = setInterval(ping, INTERVAL_MS)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [pathname])
}
