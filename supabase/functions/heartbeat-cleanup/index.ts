// ============================================================
// Supabase Edge Function: heartbeat-cleanup
// Runs every 5 minutes via cron
// Marks sessions as inactive if no heartbeat for 10+ minutes
// Cleans old heartbeat rows (older than 7 days)
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

Deno.serve(async (req: Request) => {
  const authHeader = req.headers.get('Authorization')
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  try {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

    // Mark sessions as inactive if no heartbeat for 10+ minutes
    const { count: deactivated } = await supabase
      .from('sessions')
      .update({ is_active: false, logged_out_at: new Date().toISOString() })
      .eq('is_active', true)
      .lt('last_heartbeat_at', tenMinutesAgo)

    // Clean old heartbeat rows
    const { count: cleaned } = await supabase
      .from('heartbeats')
      .delete()
      .lt('pinged_at', sevenDaysAgo)

    const result = {
      success: true,
      sessions_deactivated: deactivated ?? 0,
      heartbeats_cleaned: cleaned ?? 0,
      ran_at: new Date().toISOString(),
    }

    console.log('[heartbeat-cleanup]', JSON.stringify(result))
    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('[heartbeat-cleanup] Error:', err)
    return new Response(JSON.stringify({ success: false, error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
