import { json, requireUser } from '../../_lib.js';
import { getSubscription, planFromSubscription, PLANS, PRO_PRICE, TTLS } from '../../_plans.js';
import { stripeConfigured } from '../../_stripe.js';

/**
 * GET /api/billing — the caller's plan, its limits, and whether Pro
 * checkout is open. Signed-out callers get the free plan.
 * { plan, available, price, status, currentPeriodEnd, manageable, limits, plans }
 */
export async function onRequestGet(context) {
  const { env } = context;
  const user = await requireUser(context);
  const sub = user ? await getSubscription(env, user.id) : null;
  const plan = planFromSubscription(sub);
  const limits = (p) => ({ ...p, ttlMs: Object.fromEntries(p.ttls.map((t) => [t, TTLS[t]])) });
  return json(
    {
      plan: plan.id,
      signedIn: Boolean(user),
      available: stripeConfigured(env),
      price: PRO_PRICE,
      status: sub?.status ?? null,
      currentPeriodEnd: sub?.current_period_end ?? null,
      manageable: Boolean(sub?.stripe_customer_id) && stripeConfigured(env),
      limits: limits(plan),
      plans: { free: limits(PLANS.free), pro: limits(PLANS.pro) },
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}
