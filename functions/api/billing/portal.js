import { bad, json, requireUser } from '../../_lib.js';
import { getSubscription } from '../../_plans.js';
import { stripeConfigured, stripePost } from '../../_stripe.js';

/** POST /api/billing/portal — Stripe customer portal (cancel, card, invoices). Returns { url }. */
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!stripeConfigured(env)) return json({ error: 'Billing is not open yet.', code: 'billing_unavailable' }, 503);
  const user = await requireUser(context);
  if (!user) return bad('Not signed in.', 401);
  const sub = await getSubscription(env, user.id);
  if (!sub?.stripe_customer_id) return bad('No billing account yet.', 404);
  try {
    const s = await stripePost(env, 'billing_portal/sessions', {
      customer: sub.stripe_customer_id,
      return_url: new URL(request.url).origin + '/',
    });
    return json({ url: s.url });
  } catch (e) {
    console.error('portal failed', e.message);
    return json({ error: 'Could not open billing — try again.', code: 'stripe_error' }, 502);
  }
}
