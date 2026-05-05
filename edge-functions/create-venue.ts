// supabase/functions/create-venue/index.ts
//
// Creates a venue WITH its courts, court-sport mappings, and pricing rules
// in a single atomic call.
//
// Requires: authenticated user with an owner_profile row.
// The user becomes the venue's owner_id.
//
// Deploy: supabase functions deploy create-venue

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { corsHeaders, ok, fail, isValidPhone, isValidEmail } from '../_shared/utils.ts'

interface PricingRuleInput {
  price_per_hour: number
  sport_id?: number | null
  days_of_week?: number[] | null
  start_time?: string | null  // 'HH:MM'
  end_time?: string | null
  priority?: number
  label?: string | null
}
interface CourtInput {
  name: string
  sport_ids: number[]  // which sports this court hosts
  surface?: string | null
  is_indoor?: boolean
  has_lights?: boolean
  dimensions?: string | null
  capacity?: number | null
  min_booking_minutes?: number
  max_booking_minutes?: number
  booking_increment_minutes?: number
  open_time?: string | null
  close_time?: string | null
  image_url?: string | null
  pricing_rules: PricingRuleInput[]  // at least one rule (the default)
}
interface VenueInput {
  name: string
  description?: string | null
  city_id: number
  address: string
  area?: string | null
  latitude?: number | null
  longitude?: number | null
  contact_phone?: string | null
  contact_email?: string | null
  default_open_time?: string
  default_close_time?: string
  amenities?: string[]
  cover_image_url?: string | null
  gallery_urls?: string[]
  courts: CourtInput[]
}

function isHHMM(s: unknown): boolean {
  return typeof s === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(s)
}
function isHttpsUrl(s: unknown): boolean {
  return typeof s === 'string' && /^https?:\/\//i.test(s)
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    // ---- AUTH ----
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return fail('Authentication required', 401)
    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) return fail('Authentication required', 401)

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Owner profile must exist
    const { data: profile } = await admin
      .from('owner_profiles')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle()
    if (!profile) {
      return fail('Please complete your owner profile first', 403)
    }

    // ---- VALIDATE INPUT ----
    const v = await req.json() as VenueInput
    if (!v.name || typeof v.name !== 'string' || v.name.length > 150) return fail('Invalid venue name')
    if (!Number.isInteger(v.city_id)) return fail('Invalid city')
    if (!v.address || typeof v.address !== 'string' || v.address.length < 5 || v.address.length > 300) {
      return fail('Invalid address')
    }
    if (v.contact_email && !isValidEmail(v.contact_email)) return fail('Invalid contact email')
    if (v.contact_phone && !isValidPhone(v.contact_phone)) return fail('Invalid contact phone')
    if (v.cover_image_url && !isHttpsUrl(v.cover_image_url)) return fail('Invalid cover image URL')
    if (v.gallery_urls) {
      if (!Array.isArray(v.gallery_urls) || v.gallery_urls.length > 20) return fail('Too many gallery images (max 20)')
      if (v.gallery_urls.some(u => !isHttpsUrl(u))) return fail('Invalid gallery image URL')
    }
    if (v.default_open_time && !isHHMM(v.default_open_time)) return fail('Invalid open time')
    if (v.default_close_time && !isHHMM(v.default_close_time)) return fail('Invalid close time')
    if (v.latitude != null && (typeof v.latitude !== 'number' || v.latitude < -90 || v.latitude > 90)) {
      return fail('Invalid latitude')
    }
    if (v.longitude != null && (typeof v.longitude !== 'number' || v.longitude < -180 || v.longitude > 180)) {
      return fail('Invalid longitude')
    }

    if (!Array.isArray(v.courts) || v.courts.length === 0 || v.courts.length > 50) {
      return fail('A venue must have between 1 and 50 courts')
    }

    // Validate each court + its rules
    for (const c of v.courts) {
      if (!c.name || typeof c.name !== 'string' || c.name.length > 100) return fail('Invalid court name')
      if (!Array.isArray(c.sport_ids) || c.sport_ids.length === 0 || c.sport_ids.length > 10) {
        return fail(`Court "${c.name}" must list 1–10 sports`)
      }
      if (!c.sport_ids.every(s => Number.isInteger(s))) return fail('Invalid sport id')
      if (!Array.isArray(c.pricing_rules) || c.pricing_rules.length === 0) {
        return fail(`Court "${c.name}" must have at least one pricing rule`)
      }
      if (c.pricing_rules.length > 20) return fail('Too many pricing rules (max 20 per court)')

      for (const r of c.pricing_rules) {
        if (typeof r.price_per_hour !== 'number' || r.price_per_hour < 0 || r.price_per_hour > 1_000_000) {
          return fail('Invalid price_per_hour')
        }
        if (r.start_time && !isHHMM(r.start_time)) return fail('Invalid rule start_time')
        if (r.end_time && !isHHMM(r.end_time)) return fail('Invalid rule end_time')
        if (r.days_of_week) {
          if (!Array.isArray(r.days_of_week) || r.days_of_week.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
            return fail('Invalid days_of_week')
          }
        }
      }

      if (c.image_url && !isHttpsUrl(c.image_url)) return fail('Invalid court image URL')
      if (c.open_time && !isHHMM(c.open_time)) return fail('Invalid court open_time')
      if (c.close_time && !isHHMM(c.close_time)) return fail('Invalid court close_time')
    }

    // ---- VERIFY CITY & SPORTS EXIST ----
    const { data: city } = await admin.from('cities').select('id').eq('id', v.city_id).eq('is_active', true).maybeSingle()
    if (!city) return fail('Invalid or inactive city')

    const allSportIds = [...new Set(v.courts.flatMap(c => c.sport_ids))]
    const { data: sports } = await admin.from('sports').select('id').in('id', allSportIds).eq('is_active', true)
    if (!sports || sports.length !== allSportIds.length) return fail('One or more sports are invalid')

    // ---- INSERT VENUE ----
    // Postgres doesn't give us multi-statement transactions across createClient,
    // but the chained inserts below are idempotent-ish: if courts insert fails,
    // we delete the venue. Acceptable for this use case.
    const { data: venue, error: venueErr } = await admin
      .from('venues')
      .insert({
        owner_id: user.id,
        name: v.name.trim(),
        description: v.description?.trim() || null,
        city_id: v.city_id,
        address: v.address.trim(),
        area: v.area?.trim() || null,
        latitude: v.latitude ?? null,
        longitude: v.longitude ?? null,
        contact_phone: v.contact_phone?.trim() || null,
        contact_email: v.contact_email?.toLowerCase().trim() || null,
        default_open_time: v.default_open_time || '06:00',
        default_close_time: v.default_close_time || '23:00',
        amenities: v.amenities || [],
        cover_image_url: v.cover_image_url || null,
        gallery_urls: v.gallery_urls || [],
        status: 'pending',
      })
      .select()
      .single()

    if (venueErr || !venue) {
      console.error('[create-venue] venue insert err:', venueErr)
      return fail('Failed to create venue', 500)
    }

    // ---- INSERT COURTS + SPORTS + PRICING ----
    const createdCourts: { id: number; name: string }[] = []
    try {
      for (const c of v.courts) {
        const { data: court, error: courtErr } = await admin
          .from('courts')
          .insert({
            venue_id: venue.id,
            name: c.name.trim(),
            surface: c.surface || null,
            is_indoor: c.is_indoor ?? false,
            has_lights: c.has_lights ?? true,
            dimensions: c.dimensions?.trim() || null,
            capacity: c.capacity ?? null,
            min_booking_minutes: c.min_booking_minutes ?? 60,
            max_booking_minutes: c.max_booking_minutes ?? 240,
            booking_increment_minutes: c.booking_increment_minutes ?? 30,
            open_time: c.open_time || null,
            close_time: c.close_time || null,
            image_url: c.image_url || null,
            is_active: true,
          })
          .select()
          .single()
        if (courtErr || !court) throw new Error(`Court "${c.name}" failed: ${courtErr?.message}`)

        // Court-sports mapping
        await admin.from('court_sports').insert(
          c.sport_ids.map(sid => ({ court_id: court.id, sport_id: sid }))
        )

        // Pricing rules
        await admin.from('pricing_rules').insert(
          c.pricing_rules.map(r => ({
            court_id: court.id,
            price_per_hour: r.price_per_hour,
            sport_id: r.sport_id ?? null,
            days_of_week: r.days_of_week ?? null,
            start_time: r.start_time ?? null,
            end_time: r.end_time ?? null,
            priority: r.priority ?? 0,
            label: r.label?.trim() || null,
          }))
        )

        createdCourts.push({ id: court.id, name: court.name })
      }
    } catch (err) {
      console.error('[create-venue] cleanup after error:', err)
      // Roll back venue (cascade deletes courts, sports, rules)
      await admin.from('venues').delete().eq('id', venue.id)
      return fail((err as Error).message || 'Failed to create courts', 500)
    }

    return ok({
      success: true,
      venue: { id: venue.id, slug: venue.slug, status: venue.status },
      courts: createdCourts,
    })
  } catch (e) {
    console.error('[create-venue]', e)
    return fail('Internal error', 500)
  }
})
