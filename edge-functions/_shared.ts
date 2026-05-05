// supabase/functions/_shared/utils.ts
//
// Shared helpers for all Edge Functions.

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function ok(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export function fail(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ success: false, message, ...extra }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export async function hashOTP(otp: string, email: string): Promise<string> {
  const data = new TextEncoder().encode(`${otp}:${email}`)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0')).join('')
}

export function generateOTP(): string {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return (100000 + (arr[0] % 900000)).toString()
}

export function generateToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

export function isValidEmail(e: string): boolean {
  return typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 254
}

export function isValidPhone(p: string): boolean {
  if (typeof p !== 'string') return false
  return /^(\+?\d{7,15})$/.test(p.replace(/[\s\-()]/g, ''))
}

export function normalizeEmail(e: string): string {
  return String(e).toLowerCase().trim()
}

export function isValidIsoDateTime(s: unknown): boolean {
  if (typeof s !== 'string') return false
  const d = new Date(s)
  return !isNaN(d.getTime()) && s.length >= 19  // basic guard against garbage
}

// Validate that startISO < endISO and the duration is reasonable
export interface TimeRangeCheck {
  start: Date
  end: Date
  durationMinutes: number
}
export function parseTimeRange(
  startISO: string,
  endISO: string,
  opts: { minMinutes?: number; maxMinutes?: number; mustBeFuture?: boolean } = {}
): TimeRangeCheck | { error: string } {
  if (!isValidIsoDateTime(startISO)) return { error: 'Invalid start time format' }
  if (!isValidIsoDateTime(endISO)) return { error: 'Invalid end time format' }
  const start = new Date(startISO)
  const end = new Date(endISO)
  if (end <= start) return { error: 'End time must be after start time' }
  const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60000)
  if (opts.minMinutes && durationMinutes < opts.minMinutes) {
    return { error: `Booking must be at least ${opts.minMinutes} minutes` }
  }
  if (opts.maxMinutes && durationMinutes > opts.maxMinutes) {
    return { error: `Booking cannot exceed ${opts.maxMinutes} minutes` }
  }
  if (opts.mustBeFuture && start <= new Date(Date.now() - 5 * 60_000)) {
    return { error: 'Booking start time must be in the future' }
  }
  return { start, end, durationMinutes }
}

// Pakistan-aware: check increment alignment
// e.g. for a 30-min increment court, valid starts are :00 and :30
export function isAlignedToIncrement(d: Date, incrementMinutes: number): boolean {
  // Convert to Karachi local minutes-of-day
  const karachi = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Karachi' }))
  const minutes = karachi.getHours() * 60 + karachi.getMinutes()
  return minutes % incrementMinutes === 0
}
