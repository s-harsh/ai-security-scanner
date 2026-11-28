// Minimal dependency-free, in-memory sliding-window rate limiter for the
// scan Route Handlers. This mirrors the intent of the Express
// `express-rate-limit` middleware that used to sit in front of these
// endpoints, adapted for serverless Route Handlers (no shared process-wide
// state across cold starts/instances is assumed or required — a false
// negative after a cold start just means slightly more generous limiting,
// not broken functionality).

const WINDOW_MS = 15 * 60 * 1000 // 15 minutes
const MAX_REQUESTS = 10 // per IP, per window

interface Bucket {
  count: number
  windowStart: number
}

// Keyed by client IP. Lives for the lifetime of this serverless instance.
const buckets = new Map<string, Bucket>()

/**
 * Returns true if the request from `ip` is within the allowed rate, and
 * records this request against its bucket. Returns false if the caller
 * should be rejected with a 429.
 */
export function checkRateLimit(ip: string): boolean {
  const now = Date.now()
  const bucket = buckets.get(ip)

  if (!bucket || now - bucket.windowStart > WINDOW_MS) {
    buckets.set(ip, { count: 1, windowStart: now })
    return true
  }

  if (bucket.count >= MAX_REQUESTS) {
    return false
  }

  bucket.count += 1
  return true
}

/**
 * Best-effort extraction of the caller's IP from forwarding headers set by
 * Vercel's edge network. Falls back to a constant key (shared global
 * bucket) when no forwarding header is present, e.g. in local dev.
 */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get('x-forwarded-for')
  if (forwardedFor) {
    return forwardedFor.split(',')[0].trim()
  }
  const realIp = request.headers.get('x-real-ip')
  if (realIp) {
    return realIp
  }
  return 'unknown'
}
