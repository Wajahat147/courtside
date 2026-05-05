// supabase/functions/send-otp/index.ts
//
// Server-side OTP. Identical pattern to v1 but with more purposes
// supported (booking, owner_signup, user_signup, password_reset).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import {
  corsHeaders, ok, fail, hashOTP, generateOTP,
  isValidEmail, normalizeEmail,
} from '../_shared/utils.ts'

const OTP_EXPIRY_MINUTES = 10
const MAX_REQUESTS_PER_HOUR = 5

const VALID_PURPOSES = ['booking', 'owner_signup', 'user_signup', 'password_reset']

async function sendEmail(to: string, otp: string, purpose: string): Promise<void> {
  const apiKey = Deno.env.get('RESEND_API_KEY')
  const fromEmail = Deno.env.get('OTP_FROM_EMAIL') ?? 'onboarding@resend.dev'
  const appName = Deno.env.get('APP_NAME') ?? 'Courtside'

  const purposeText = ({
    booking: 'your booking',
    owner_signup: 'venue owner registration',
    user_signup: 'account verification',
    password_reset: 'password reset',
  } as Record<string, string>)[purpose] ?? 'verification'

  if (!apiKey) {
    console.warn('[send-otp] RESEND_API_KEY not set. Logging only.')
    console.log(`[send-otp] OTP for ${to}: ${otp}`)
    return
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [to],
      subject: `${appName}: your verification code`,
      html: `
        <div style="font-family: system-ui, sans-serif; max-width: 500px; margin: auto; padding: 20px;">
          <h2 style="color: #f39c12; margin-bottom: 8px;">${appName}</h2>
          <p style="color: #333;">Your verification code for ${purposeText}:</p>
          <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px;
                      background: #f8f9fa; padding: 20px; text-align: center;
                      border-radius: 8px; margin: 20px 0; color: #2c3e50;">
            ${otp}
          </div>
          <p style="color: #666; font-size: 14px;">
            This code expires in ${OTP_EXPIRY_MINUTES} minutes.
          </p>
          <p style="color: #999; font-size: 12px; margin-top: 30px;">
            If you didn't request this, ignore this email — no account changes have been made.
          </p>
        </div>
      `,
    }),
  })

  if (!response.ok) {
    const err = await response.text()
    throw new Error(`Email send failed: ${err}`)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { email, purpose } = await req.json()

    if (!email || !isValidEmail(email)) return fail('Invalid email address')
    if (!VALID_PURPOSES.includes(purpose)) return fail('Invalid purpose')

    const normalizedEmail = normalizeEmail(email)
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Rate limit
    const oneHourAgo = new Date(Date.now() - 3600_000).toISOString()
    const { count } = await supabase
      .from('otp_verifications')
      .select('*', { count: 'exact', head: true })
      .eq('email', normalizedEmail)
      .eq('purpose', purpose)
      .gte('created_at', oneHourAgo)

    if ((count ?? 0) >= MAX_REQUESTS_PER_HOUR) {
      return fail('Too many requests. Please try again in an hour.', 429)
    }

    const otp = generateOTP()
    const otpHash = await hashOTP(otp, normalizedEmail)
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60_000).toISOString()

    // Invalidate prior unverified OTPs
    await supabase.from('otp_verifications')
      .delete()
      .eq('email', normalizedEmail)
      .eq('purpose', purpose)
      .eq('verified', false)

    const { error: insertErr } = await supabase
      .from('otp_verifications')
      .insert({ email: normalizedEmail, otp_hash: otpHash, purpose, expires_at: expiresAt })

    if (insertErr) {
      console.error('[send-otp] insert err:', insertErr)
      return fail('Internal error', 500)
    }

    try {
      await sendEmail(normalizedEmail, otp, purpose)
    } catch (e) {
      console.error('[send-otp] email err:', e)
      return fail('Failed to send email', 500)
    }

    return ok({
      success: true,
      message: `Verification code sent to ${normalizedEmail}`,
      expiry_minutes: OTP_EXPIRY_MINUTES,
    })
  } catch (e) {
    console.error('[send-otp]', e)
    return fail('Internal error', 500)
  }
})
