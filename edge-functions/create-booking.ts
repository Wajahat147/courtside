// supabase/functions/create-booking/index.ts
//
// Server-side booking creation for the multi-sport platform.
//
// Validates:
//   - User is authenticated (no more anonymous bookings — required by schema)
//   - Court exists, is active, parent venue is verified
//   - Sport is one this court hosts
//   - Time range is valid: aligned to increment, within min/max duration,
//     within court/venue operating hours, in the future
//   - No overlap with existing bookings (the EXCLUDE constraint catches races
//     but we also check first for a friendlier error)
//
// Pricing:
//   - Calls resolve_price() RPC to find the highest-priority matching rule
//   - Snapshots price_per_hour and amount onto the booking row
//
// Deploy: supabase functions deploy create-booking

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import {
  corsHeaders, ok, fail, parseTimeRange, isValidPhone,
} from '../_shared/utils.ts'

interface Body {
  court_id: number
  sport_id: number
  start_time: string  // ISO timestamp with timezone
  end_time: string    // ISO timestamp with timezone
  player_name: string
  player_phone: string
  team_size?: number | null
  notes?: string | null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    // ---- AUTH (required for v2) ----
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return fail('Authentication required', 401)

    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )
    const { data: { user }, error: authErr } = await userClient.auth.getUser()
    if (authErr || !user) return fail('Authentication required', 401)

    // ---- PARSE INPUT ----
    const body = await req.json() as Body
    const {
      court_id, sport_id, start_time, end_time,
      player_name, player_phone, team_size, notes,
    } = body

    if (!Number.isInteger(court_id) || court_id <= 0) return fail('Invalid court_id')
    if (!Number.isInteger(sport_id) || sport_id <= 0) return fail('Invalid sport_id')
    if (typeof player_name !== 'string' || player_name.trim().length < 1 || player_name.length > 100) {
      return fail('Invalid player name')
    }
    if (typeof player_phone !== 'string' || !isValidPhone(player_phone)) {
      return fail('Invalid phone number')
    }
    if (team_size != null) {
      const n = Number(team_size)
      if (!Number.isInteger(n) || n < 1 || n > 100) return fail('Invalid team size')
    }
    if (notes != null && (typeof notes !== 'string' || notes.length > 500)) {
      return fail('Notes too long')
    }

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // ---- LOAD COURT (with venue + sports) ----
    const { data: court, error: courtErr } = await admin
      .from('courts')
      .select(`
        id, name, is_active, min_booking_minutes, max_booking_minutes,
        booking_increment_minutes, open_time, close_time,
        venue:venues!inner(id, status, default_open_time, default_close_time),
        court_sports(sport_id)
      `)
      .eq('id', court_id)
      .single()

    if (courtErr || !court) return fail('Court not found', 404)
    if (!court.is_active) return fail('Court is not currently available')
    // venue is returned as an array even with !inner; normalize
    const venue: any = Array.isArray(court.venue) ? court.venue[0] : court.venue
    if (!venue || venue.status !== 'verified') {
      return fail('Venue is not currently available')
    }

    const supportedSports = (court.court_sports || []).map((cs: any) => cs.sport_id)
    if (!supportedSports.includes(sport_id)) {
      return fail('This court does not support that sport')
    }

    // ---- VALIDATE TIME RANGE ----
    const tr = parseTimeRange(start_time, end_time, {
      minMinutes: court.min_booking_minutes,
      maxMinutes: court.max_booking_minutes,
      mustBeFuture: true,
    })
    if ('error' in tr) return fail(tr.error)

    // Increment alignment (in Karachi local time)
    const inc = court.booking_increment_minutes
    const startKarachi = new Date(tr.start.toLocaleString('en-US', { timeZone: 'Asia/Karachi' }))
    const startMins = startKarachi.getHours() * 60 + startKarachi.getMinutes()
    if (startMins % inc !== 0 || tr.durationMinutes % inc !== 0) {
      return fail(`Booking start time and duration must be in ${inc}-minute increments`)
    }

    // Within operating hours (court overrides venue)
    const openTime = court.open_time || venue.default_open_time
    const closeTime = court.close_time || venue.default_close_time
    const openMins = parseTimeStr(openTime)
    const closeMins = parseTimeStr(closeTime)

    const endKarachi = new Date(tr.end.toLocaleString('en-US', { timeZone: 'Asia/Karachi' }))
    const endMins = endKarachi.getHours() * 60 + endKarachi.getMinutes()
    // Note: if endMins === 0, that means midnight — treat as "end of day" 1440
    const adjustedEndMins = endMins === 0 ? 1440 : endMins

    if (startMins < openMins || adjustedEndMins > closeMins) {
      return fail(`Booking must be within operating hours (${openTime}–${closeTime})`)
    }

    // Same calendar day in Karachi (no booking that crosses midnight, for v1 simplicity)
    const startDateKarachi = startKarachi.toDateString()
    const endDateKarachi = new Date(
      new Date(tr.end.getTime() - 1).toLocaleString('en-US', { timeZone: 'Asia/Karachi' })
    ).toDateString()
    if (startDateKarachi !== endDateKarachi) {
      return fail('Booking cannot cross midnight. Please book separate sessions.')
    }

    // ---- CONFLICT CHECK (best-effort; DB constraint is the guarantee) ----
    const { data: conflicts } = await admin
      .from('bookings')
      .select('id')
      .eq('court_id', court_id)
      .not('status', 'in', '(cancelled,rejected)')
      .overlaps('time_range', `[${tr.start.toISOString()},${tr.end.toISOString()})`)

    if (conflicts && conflicts.length > 0) {
      return fail('That time is already booked. Please choose another.', 409)
    }

    // ---- RESOLVE PRICE ----
    const { data: priceData, error: priceErr } = await admin.rpc('resolve_price', {
      p_court_id: court_id,
      p_sport_id: sport_id,
      p_start_time: tr.start.toISOString(),
      p_end_time: tr.end.toISOString(),
    })
    if (priceErr || !priceData || priceData.length === 0) {
      console.error('[create-booking] no price rule:', priceErr)
      return fail('No pricing configured for that time. Please choose another slot.', 400)
    }
    const { price_per_hour, rule_id } = priceData[0]
    const amount = Math.round((Number(price_per_hour) * tr.durationMinutes / 60) * 100) / 100

    // ---- INSERT ----
    const { data: booking, error: insertErr } = await admin
      .from('bookings')
      .insert({
        court_id,
        sport_id,
        user_id: user.id,
        time_range: `[${tr.start.toISOString()},${tr.end.toISOString()})`,
        player_name: player_name.trim(),
        player_phone: player_phone.trim(),
        team_size: team_size ?? null,
        notes: notes?.trim() || null,
        duration_minutes: tr.durationMinutes,
        price_per_hour,
        amount,
        pricing_rule_id: rule_id,
        status: 'pending_payment',
      })
      .select()
      .single()

    if (insertErr) {
      // 23P01 = exclusion_violation (overlapping booking caught at DB level)
      if (insertErr.code === '23P01' || insertErr.code === '23505') {
        return fail('That time was just taken. Please choose another.', 409)
      }
      console.error('[create-booking] insert err:', insertErr)
      return fail('Failed to create booking', 500)
    }

    return ok({
      success: true,
      booking: {
        id: booking.id,
        amount: booking.amount,
        duration_minutes: booking.duration_minutes,
        status: booking.status,
        time_range: booking.time_range,
      },
    })
  } catch (e) {
    console.error('[create-booking]', e)
    return fail('Internal error', 500)
  }
})

function parseTimeStr(t: string): number {
  // 'HH:MM' or 'HH:MM:SS' → minutes from midnight
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}
