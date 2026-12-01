import { json } from '../../_lib.js';
import { ensureSchema } from '../../_schema.js';
import { verifyStripeSignature } from '../../_stripe.js';

/**
 * POST /api/billing/webhook — Stripe → D1. The ONLY writer of
 * `subscriptions`. Unsigned or badly signed calls are rejected (400) and
 * change nothing. Each event id is recorded once, so Stripe's retries
 * are no-ops.
 *
 * Handled:
 *   checkout.session.completed            → bind customer + subscription to the user, active
 *   customer.subscription.created/updated → status + current_period_end
 *   customer.subscription.deleted         → canceled (Pro off)
 */
const toMs = (sec) => (Number.isFinite(sec) ? sec * 1000 : null);

function periodEnd(sub) {
  // Stripe API 2025-03-31+ moved current_period_end onto the items.
  return toMs(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end);
}

// updated_at holds the Stripe event time; an older event never overwrites
// a newer one (Stripe does not guarantee delivery order).
async function upsert(env, userId, fields, eventMs) {
  await env.DB.prepare(
    `INSERT INTO subscriptions (user_id, status, current_period_end, stripe_customer_id, stripe_subscription_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       status = excluded.status,
       current_period_end = COALESCE(excluded.current_period_end, subscriptions.current_period_end),
       stripe_customer_id = COALESCE(excluded.stripe_customer_id, subscriptions.stripe_customer_id),
       stripe_subscription_id = COALESCE(excluded.stripe_subscription_id, subscriptions.stripe_subscription_id),
       updated_at = excluded.updated_at
     WHERE excluded.updated_at >= subscriptions.updated_at`
  )
    .bind(userId, fields.status, fields.currentPeriodEnd ?? null, fields.customer ?? null, fields.subscription ?? null, eventMs)
    .run();
}

async function userForSubscription(env, sub) {
  if (sub.metadata?.user_id) return sub.metadata.user_id;
  const row = await env.DB.prepare(
    'SELECT user_id FROM subscriptions WHERE stripe_subscription_id = ? OR stripe_customer_id = ? LIMIT 1'
  )
    .bind(sub.id, sub.customer)
    .first();
  return row?.user_id ?? null;
}

export async function onRequestPost({ request, env }) {
  const raw = await request.text();
  const ok = await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return json({ error: 'bad signature' }, 400);
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  await ensureSchema(env);
  const fresh = await env.DB.prepare('INSERT OR IGNORE INTO stripe_events (id, received_at) VALUES (?, ?)')
    .bind(String(event.id), Date.now())
    .run();
  if (!fresh.meta?.changes) return json({ received: true, duplicate: true });

  const obj = event.data?.object || {};
  const eventMs = toMs(event.created) ?? Date.now();
  switch (event.type) {
    case 'checkout.session.completed': {
      const userId = obj.client_reference_id || obj.metadata?.user_id;
      if (userId && obj.mode === 'subscription') {
        await upsert(env, userId, { status: 'active', customer: obj.customer, subscription: obj.subscription }, eventMs);
      }
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const userId = await userForSubscription(env, obj);
      if (userId) {
        await upsert(env, userId, {
          status: event.type === 'customer.subscription.deleted' ? 'canceled' : obj.status,
          currentPeriodEnd: periodEnd(obj),
          customer: obj.customer,
          subscription: obj.id,
        }, eventMs);
      } else {
        console.warn('subscription event with no matching user', event.id);
      }
      break;
    }
    default:
      break;
  }
  return json({ received: true });
}
