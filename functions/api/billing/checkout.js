import { bad, json, requireUser } from '../../_lib.js';
import { getSubscription, planFromSubscription } from '../../_plans.js';
import { stripeConfigured, stripePost } from '../../_stripe.js';

/**
 * POST /api/billing/checkout — start a Stripe Checkout session for
 * Clipbin Pro (US$3.99/mo) and return { url } to redirect to.
 * The user id rides on client_reference_id AND the subscription's
 * metadata, so the webhook can bind the payment to the account no
 * matter which event arrives first.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!stripeConfigured(env)) {
    return json({ error: 'Pro checkout is not open yet.', code: 'billing_unavailable' }, 503);
  }
  const user = await requireUser(context);
  if (!user) return bad('Sign in first — Pro is tied to your account.', 401);
  const sub = await getSubscription(env, user.id);
  if (planFromSubscription(sub).id === 'pro') return bad('You already have Pro.', 409);

  const origin = new URL(request.url).origin;
  const params = {
    mode: 'subscription',
    'line_items[0][price]': env.STRIPE_PRICE_PRO,
    'line_items[0][quantity]': 1,
    client_reference_id: user.id,
    'metadata[user_id]': user.id,
    'subscription_data[metadata][user_id]': user.id,
    allow_promotion_codes: 'true',
    success_url: `${origin}/?pro=success`,
    cancel_url: `${origin}/?pro=cancel`,
  };
  if (sub?.stripe_customer_id) params.customer = sub.stripe_customer_id;
  else params.customer_email = user.email;
  try {
    const session = await stripePost(env, 'checkout/sessions', params);
    return json({ url: session.url });
  } catch (e) {
    console.error('checkout failed', e.message);
    return json({ error: 'Could not start checkout — try again.', code: 'stripe_error' }, 502);
  }
}
