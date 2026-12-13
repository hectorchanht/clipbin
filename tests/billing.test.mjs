// Clipbin Pro billing seam suite (2026-12-01). Stripe is mocked at the
// fetch boundary; the webhook is driven with payloads signed exactly the
// way Stripe signs them. D1 `subscriptions` is the source of truth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeCiphertext } from './helpers/http.mjs';
import { onRequestGet as status } from '../functions/api/billing/index.js';
import { onRequestPost as checkout } from '../functions/api/billing/checkout.js';
import { onRequestPost as portal } from '../functions/api/billing/portal.js';
import { onRequestPost as webhook } from '../functions/api/billing/webhook.js';
import { onRequestPost as createShare } from '../functions/api/shares.js';
import { signStripePayload, verifyStripeSignature } from '../functions/_stripe.js';

const STRIPE = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_PRO: 'price_pro399', STRIPE_WEBHOOK_SECRET: 'whsec_test' };

function mockStripe() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.stripe.com/v1/')) throw new Error('unexpected fetch ' + u);
    const form = Object.fromEntries(new URLSearchParams(init.body));
    calls.push({ path: u.slice(26), form, auth: init.headers.Authorization });
    const url2 = u.includes('billing_portal') ? 'https://billing.stripe.com/p/session_x' : 'https://checkout.stripe.com/c/pay/cs_test_x';
    return new Response(JSON.stringify({ id: 'cs_x', url: url2 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return calls;
}

async function deliver(h, event, secret = STRIPE.STRIPE_WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  return h.call(webhook, { method: 'POST', raw, headers: { 'Stripe-Signature': await signStripePayload(raw, secret) } });
}

const subEvent = (id, type, sub, created = Math.floor(Date.now() / 1000)) => ({ id, type, created, data: { object: sub } });

test('billing is OFF without Stripe keys: status says unavailable, checkout is 503 billing_unavailable', async () => {
  const h = harness();
  const s = await h.call(status, {});
  assert.equal(s.data.plan, 'free');
  assert.equal(s.data.available, false);
  assert.equal(s.data.price.label, 'US$3.99/mo');
  assert.equal(s.data.price.amount, 399);
  const u = await h.signIn();
  const c = await h.call(checkout, { method: 'POST', cookie: u.cookie });
  assert.equal(c.status, 503);
  assert.equal(c.data.code, 'billing_unavailable');
});

test('checkout: signed-in user gets a Stripe Checkout URL for the US$3.99 price, bound to their id', async () => {
  const calls = mockStripe();
  const h = harness(STRIPE);
  assert.equal((await h.call(checkout, { method: 'POST' })).status, 401, 'must sign in');
  const u = await h.signIn();
  const r = await h.call(checkout, { method: 'POST', cookie: u.cookie });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const f = calls[0].form;
  assert.equal(calls[0].path, 'checkout/sessions');
  assert.equal(calls[0].auth, 'Bearer sk_test_x');
  assert.equal(f.mode, 'subscription');
  assert.equal(f['line_items[0][price]'], 'price_pro399');
  assert.equal(f.client_reference_id, u.id);
  assert.equal(f['subscription_data[metadata][user_id]'], u.id);
  assert.equal(f.customer_email, u.email);
  assert.equal(f.success_url, 'https://clipbin.test/?pro=success');
});

test('webhook rejects unsigned, wrongly signed and replayed (stale) events, changing nothing', async () => {
  const h = harness(STRIPE);
  const u = await h.signIn();
  const ev = subEvent('evt_1', 'customer.subscription.updated', { id: 'sub_1', customer: 'cus_1', status: 'active', metadata: { user_id: u.id } });
  const raw = JSON.stringify(ev);
  assert.equal((await h.call(webhook, { method: 'POST', raw })).status, 400);
  assert.equal((await deliver(h, ev, 'whsec_wrong')).status, 400);
  const stale = await signStripePayload(raw, STRIPE.STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600);
  assert.equal((await h.call(webhook, { method: 'POST', raw, headers: { 'Stripe-Signature': stale } })).status, 400);
  // tampered body with a valid header for the original
  const hdr = await signStripePayload(raw, STRIPE.STRIPE_WEBHOOK_SECRET);
  assert.equal((await h.call(webhook, { method: 'POST', raw: raw.replace('active', 'trialing'), headers: { 'Stripe-Signature': hdr } })).status, 400);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM subscriptions').get().n, 0);
  assert.equal(await verifyStripeSignature(raw, hdr, STRIPE.STRIPE_WEBHOOK_SECRET), true);
});

test('full Pro lifecycle: checkout completed → Pro unlocks 30-day links → cancel → back to free', async () => {
  const h = harness(STRIPE);
  const u = await h.signIn();
  const share30 = () => h.call(createShare, { method: 'POST', cookie: u.cookie, body: { ciphertext: fakeCiphertext(), ttl: '30d' } });
  assert.equal((await share30()).status, 402, 'free before paying');

  const t0 = Math.floor(Date.now() / 1000);
  assert.equal((await deliver(h, subEvent('evt_cs', 'checkout.session.completed',
    { mode: 'subscription', client_reference_id: u.id, customer: 'cus_9', subscription: 'sub_9' }, t0))).status, 200);
  const end = t0 + 30 * 86400;
  // Newer API shape: current_period_end lives on the item.
  await deliver(h, subEvent('evt_up', 'customer.subscription.updated',
    { id: 'sub_9', customer: 'cus_9', status: 'active', metadata: { user_id: u.id }, items: { data: [{ current_period_end: end }] } }, t0 + 1));

  const s = await h.call(status, { cookie: u.cookie });
  assert.equal(s.data.plan, 'pro');
  assert.equal(s.data.currentPeriodEnd, end * 1000);
  assert.equal(s.data.manageable, true);
  assert.equal((await share30()).status, 201, 'Pro unlocks 30-day links');

  await deliver(h, subEvent('evt_del', 'customer.subscription.deleted',
    { id: 'sub_9', customer: 'cus_9', status: 'canceled', metadata: {} }, t0 + 2));
  assert.equal((await h.call(status, { cookie: u.cookie })).data.plan, 'free');
  assert.equal((await share30()).status, 402, 'cancel removes Pro');
});

test('webhook is idempotent and ignores out-of-order (older) events', async () => {
  const h = harness(STRIPE);
  const u = await h.signIn();
  const t0 = Math.floor(Date.now() / 1000);
  const del = subEvent('evt_d', 'customer.subscription.deleted', { id: 's', customer: 'c', status: 'canceled', metadata: { user_id: u.id } }, t0 + 10);
  await deliver(h, del);
  const dup = await deliver(h, del);
  assert.equal(dup.data.duplicate, true);
  // An older "active" delivered late must not resurrect Pro.
  await deliver(h, subEvent('evt_old', 'customer.subscription.updated', { id: 's', customer: 'c', status: 'active', metadata: { user_id: u.id } }, t0));
  assert.equal(h.db._raw.prepare('SELECT status FROM subscriptions WHERE user_id = ?').get(u.id).status, 'canceled');
});

test('subscription events without metadata find the user by customer id', async () => {
  const h = harness(STRIPE);
  const u = await h.signIn();
  const t0 = Math.floor(Date.now() / 1000);
  await deliver(h, subEvent('e1', 'checkout.session.completed', { mode: 'subscription', client_reference_id: u.id, customer: 'cus_k', subscription: 'sub_k' }, t0));
  await deliver(h, subEvent('e2', 'customer.subscription.updated', { id: 'sub_k', customer: 'cus_k', status: 'past_due', current_period_end: t0 + 86400 }, t0 + 1));
  const row = h.db._raw.prepare('SELECT * FROM subscriptions WHERE user_id = ?').get(u.id);
  assert.equal(row.status, 'past_due');
  assert.equal((await h.call(status, { cookie: u.cookie })).data.plan, 'pro', 'past_due keeps Pro while Stripe retries');
});

test('portal: needs a billing account; returns the Stripe portal URL', async () => {
  const calls = mockStripe();
  const h = harness(STRIPE);
  const u = await h.signIn();
  assert.equal((await h.call(portal, { method: 'POST', cookie: u.cookie })).status, 404);
  h.makePro(u.id);
  const r = await h.call(portal, { method: 'POST', cookie: u.cookie });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/billing\.stripe\.com\//);
  assert.equal(calls.at(-1).form.customer, 'cus_test');
  assert.equal((await h.call(checkout, { method: 'POST', cookie: u.cookie })).status, 409, 'no double subscription');
});
