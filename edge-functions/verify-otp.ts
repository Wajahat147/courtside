// supabase/functions/verify-otp/index.ts

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import {
  corsHeaders, ok, fail, hashOTP, generateToken, timingSafeEqual, normalizeEmail,
} from '../_shared/utils.ts'

const TOKEN_VALIDITY_MINUTES = 15
const MAX_ATTEMPTS = 5

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { email, otp, purpose } = await req.json()
    if (!email || !otp || !purpose) return fail('Missing required fields')
    if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return fail('Invalid OTP format')

    const normalizedEmail = normalizeEmail(email)
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const { data: records } = await supabase
      .from('otp_verifications')
      .select('*')
      .eq('email', normalizedEmail)
      .eq('purpose', purpose)
      .eq('verified', false)
      .order('created_at', { ascending: false })
      .limit(1)

    if (!records || records.length === 0) {
      return fail('No verification code found. Please request a new one.')
    }
    const record = records[0]

    if (new Date(record.expires_at) < new Date()) {
      return fail('Code expired. Please request a new one.')
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      return fail('Too many incorrect attempts. Please request a new code.', 429)
    }

    const submittedHash = await hashOTP(otp, normalizedEmail)
    if (!timingSafeEqual(submittedHash, record.otp_hash)) {
      await supabase.from('otp_verifications')
        .update({ attempts: record.attempts + 1 })
        .eq('id', record.id)
      const left = MAX_ATTEMPTS - (record.attempts + 1)
      return fail(left > 0 ? `Invalid code. ${left} attempts left.` : 'Too many attempts.')
    }

    const token = generateToken()
    const tokenExpiresAt = new Date(Date.now() + TOKEN_VALIDITY_MINUTES * 60_000).toISOString()

    await supabase.from('otp_verifications')
      .update({ verified: true, verification_token: token, expires_at: tokenExpiresAt })
      .eq('id', record.id)

    return ok({
      success: true,
      message: 'Email verified',
      verification_token: token,
      expires_in_minutes: TOKEN_VALIDITY_MINUTES,
    })
  } catch (e) {
    console.error('[verify-otp]', e)
    return fail('Internal error', 500)
  }
})
