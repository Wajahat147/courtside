// supabase/functions/get-availability/index.ts
//
// Returns a court's bookings for a given date so the frontend can render
// the availability calendar. Public — no auth required.
//
// Input: { court_id: number, date: 'YYYY-MM-DD' }
// Output:
//   {
//     court: { id, name, open_time, close_time, increment_minutes, min/max },
//     bookings: [{ start: ISO, end: ISO, status }, ...]
//   }

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { corsHeaders, ok, fail } from '../_shared/utils.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { court_id, date } = await req.json()
    if (!Number.isInteger(court_id)) return fail('Invalid court_id')
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Invalid date')

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!  // anon is fine — RLS allows public read of active courts
    )

    const { data: court } = await supabase
      .from('courts')
      .select(`
        id, name, is_active, open_time, close_time,
        min_booking_minutes, max_booking_minutes, booking_increment_minutes,
        venue:venues!inner(status, default_open_time, default_close_time)
      `)
      .eq('id', court_id)
      .eq('is_active', true)
      .single()

    if (!court) return fail('Court not available', 404)
    const venue: any = Array.isArray(court.venue) ? court.venue[0] : court.venue
    if (!venue || venue.status !== 'verified') return fail('Venue not available', 404)

    // Get bookings via the helper RPC (defined in schema.sql)
    const { data: bookings, error } = await supabase.rpc('get_court_bookings_on_date', {
      p_court_id: court_id,
      p_date: date,
    })

    if (error) {
      console.error('[get-availability]', error)
      return fail('Failed to load availability', 500)
    }

    // Parse Postgres tstzrange ('[start,end)') to ISO start/end
    const parsed = (bookings || []).map((b: any) => {
      const range = String(b.time_range)
      const inner = range.slice(1, -1)  // strip '[' and ')'
      const [start, end] = inner.split(',').map(s => s.trim().replace(/^"|"$/g, ''))
      return { start, end, status: b.status }
    })

    return ok({
      success: true,
      court: {
        id: court.id,
        name: court.name,
        open_time: court.open_time || venue.default_open_time,
        close_time: court.close_time || venue.default_close_time,
        min_booking_minutes: court.min_booking_minutes,
        max_booking_minutes: court.max_booking_minutes,
        increment_minutes: court.booking_increment_minutes,
      },
      bookings: parsed,
    })
  } catch (e) {
    console.error('[get-availability]', e)
    return fail('Internal error', 500)
  }
})
