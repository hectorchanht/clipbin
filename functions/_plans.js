/**
 * Clipbin plans — the single place the free/Pro line is drawn.
 * The API enforces these limits; the app only displays them
 * (GET /api/billing returns them), so the two can never disagree.
 */
import { ensureSchema } from './_schema.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Every expiry a share link can have, in ms. */
export const TTLS = {
  '10m': 10 * MIN,
  '1h': HOUR,
  '1d': DAY,
  '7d': 7 * DAY,
  '30d': 30 * DAY,
};

export const PLANS = {
  free: {
    id: 'free',
    ttls: ['10m', '1h', '1d'],
    maxBytes: 64 * 1024, // ciphertext bytes (base64url text)
    burnAfterReading: true, // the wedge stays free: private + self-destructing
    viewLimits: false, // custom view counts (2-100) are Pro
    maxViews: 1,
  },
  pro: {
    id: 'pro',
    ttls: ['10m', '1h', '1d', '7d', '30d'],
    maxBytes: 1024 * 1024,
    burnAfterReading: true,
    viewLimits: true,
    maxViews: 100,
  },
};

export const PRO_PRICE = { amount: 399, currency: 'usd', interval: 'month', label: 'US$3.99/mo' };

/** Stripe statuses that keep Pro on. past_due keeps it while Stripe retries the card. */
const PRO_STATUSES = new Set(['active', 'trialing', 'past_due']);
/** Webhooks can lag a renewal by a little; don't drop a paying user in that gap. */
const GRACE_MS = 3 * DAY;

export async function getSubscription(env, userId) {
  if (!userId) return null;
  await ensureSchema(env);
  return env.DB.prepare(
    'SELECT user_id, status, current_period_end, stripe_customer_id, stripe_subscription_id FROM subscriptions WHERE user_id = ?'
  )
    .bind(userId)
    .first();
}

export function planFromSubscription(sub, now = Date.now()) {
  if (!sub || !PRO_STATUSES.has(sub.status)) return PLANS.free;
  if (sub.current_period_end && sub.current_period_end + GRACE_MS < now) return PLANS.free;
  return PLANS.pro;
}

export async function getPlan(env, userId) {
  return planFromSubscription(await getSubscription(env, userId));
}
