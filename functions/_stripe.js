/**
 * Stripe as a payment rail only (Dawn billing precedent, HuntSteals
 * 2026-11-16): D1 `subscriptions` is the source of truth for who is Pro;
 * Stripe Checkout takes the money and its signed webhook updates D1.
 * No Stripe SDK — plain fetch + WebCrypto, so it runs on Pages Functions
 * with no new dependency.
 *
 * Billing is OFF until all three are set on the Pages project:
 *   STRIPE_SECRET_KEY      sk_test_... / sk_live_...
 *   STRIPE_PRICE_PRO       price_... (US$3.99 / month, recurring)
 *   STRIPE_WEBHOOK_SECRET  whsec_... (endpoint: /api/billing/webhook)
 * While any is missing, /api/billing says available:false and checkout
 * answers 503 billing_unavailable — the app shows "Pro checkout opens
 * soon" instead of a button that fails.
 */

export function stripeConfigured(env) {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_PRO && env.STRIPE_WEBHOOK_SECRET);
}

export function stripeMode(env) {
  const k = env.STRIPE_SECRET_KEY || '';
  return k.startsWith('sk_live_') ? 'live' : k.startsWith('sk_test_') ? 'test' : null;
}

/** POST to the Stripe API with a form-encoded body. Throws on non-2xx. */
export async function stripePost(env, path, params) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, String(v));
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe ${path}: HTTP ${res.status} ${data?.error?.message || ''}`.trim());
  return data;
}

const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Verify a Stripe-Signature header (scheme v1: HMAC-SHA256 over
 * `${t}.${rawBody}` with the endpoint secret). Rejects stale timestamps
 * (replay) beyond `toleranceSec`. Returns true only on a match.
 */
export async function verifyStripeSignature(rawBody, header, secret, { now = Date.now(), toleranceSec = 300 } = {}) {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v || '');
  if (!Number.isFinite(t) || sigs.length === 0) return false;
  if (Math.abs(now / 1000 - t) > toleranceSec) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${rawBody}`)));
  return sigs.some((s) => safeEqual(s, expected));
}

/** Test/ops helper: build a valid header for a payload (same scheme Stripe uses). */
export async function signStripePayload(rawBody, secret, t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${rawBody}`)));
  return `t=${t},v1=${sig}`;
}
