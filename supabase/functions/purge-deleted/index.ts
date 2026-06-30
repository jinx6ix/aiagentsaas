// ============================================================
// Supabase Edge Function: purge-deleted
// Schedule: every hour via pg_cron or Supabase dashboard
// Permanently deletes records where deleted_at < NOW() - 24hrs
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

Deno.serve(async (req: Request) => {
  // Verify this is called from Supabase scheduler (or owner)
  const authHeader = req.headers.get('Authorization')
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  try {
    const { data, error } = await supabase.rpc('purge_expired_soft_deletes')
    if (error) throw error

    const result = { success: true, purged: data, ran_at: new Date().toISOString() }
    console.log('[purge-deleted]', JSON.stringify(result))
    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('[purge-deleted] Error:', err)
    return new Response(JSON.stringify({ success: false, error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
