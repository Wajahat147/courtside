// supabase/functions/get-price-quote/index.ts
//
// Returns the price for a proposed booking before the user confirms.
// Calls the same resolve_price() RPC that create-booking will use, so the
// quote is guaranteed accurate.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { corsHeaders, ok, fail, parseTimeRange } from '../_shared/utils.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { court_id, sport_id, start_time, end_time } = await req.json()
    if (!Number.isInteger(court_id)) return fail('Invalid court_id')
    if (!Number.isInteger(sport_id)) return fail('Invalid sport_id')

    const tr = parseTimeRange(start_time, end_time, { minMinutes: 15 })
    if ('error' in tr) return fail(tr.error)

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!  // RPC runs as security definer; service role OK here
    )

    const { data, error } = await supabase.rpc('resolve_price', {
      p_court_id: court_id,
      p_sport_id: sport_id,
      p_start_time: tr.start.toISOString(),
      p_end_time: tr.end.toISOString(),
    })

    if (error) {
      console.error('[get-price-quote]', error)
      return fail('Could not fetch price', 500)
    }
    if (!data || data.length === 0) {
      return fail('No pricing configured for that time', 400)
    }

    const { price_per_hour, rule_id } = data[0]
    const amount = Math.round((Number(price_per_hour) * tr.durationMinutes / 60) * 100) / 100

    return ok({
      success: true,
      price_per_hour: Number(price_per_hour),
      duration_minutes: tr.durationMinutes,
      amount,
      pricing_rule_id: rule_id,
    })
  } catch (e) {
    console.error('[get-price-quote]', e)
    return fail('Internal error', 500)
  }
})
