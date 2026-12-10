// Unit suite for the backend's shared helpers and plan line
// (coverage burn 2026-12-08): cookie parsing, session lookup guards,
// credential generators, constant-time compare, and the free/Pro
// decision including the renewal grace window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSessionToken,
  isValidEmail,
  randomCode,
  randomToken,
  requireUser,
  timingSafeEqual,
} from '../functions/_lib.js';
import { PLANS, planFromSubscription } from '../functions/_plans.js';
import { harness } from './helpers/http.mjs';

const req = (cookie) => new Request('https://clipbin.test/', cookie ? { headers: { Cookie: cookie } } : {});

test('getSessionToken finds clipbin_session among other cookies, not a look-alike name', () => {
  assert.equal(getSessionToken(req()), null);
  assert.equal(getSessionToken(req('clipbin_session=abc')), 'abc');
  assert.equal(getSessionToken(req('a=1; clipbin_session=abc; b=2')), 'abc');
  assert.equal(getSessionToken(req('x_clipbin_session=evil')), null);
  assert.equal(getSessionToken(req('x_clipbin_session=evil; clipbin_session=good')), 'good');
});

test('requireUser: a non-hex / wrong-length token never reaches the DB; a valid one resolves', async () => {
  const h = harness();
  const u = await h.signIn('ada@example.com');
  const ctx = (cookie) => ({ request: req(cookie), env: h.env });
  assert.equal(await requireUser(ctx()), null);
  assert.equal(await requireUser(ctx('clipbin_session=' + 'z'.repeat(64))), null);
  assert.equal(await requireUser(ctx('clipbin_session=' + 'a'.repeat(63))), null);
  assert.equal(await requireUser(ctx("clipbin_session=' OR 1=1 --")), null);
  assert.deepEqual(await requireUser(ctx(u.cookie)), { id: u.id, email: 'ada@example.com' });
});

test('randomCode is always exactly 6 digits with no leading zero; randomToken is 64 hex', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const c = randomCode();
    assert.match(c, /^[1-9]\d{5}$/);
    seen.add(c);
  }
  assert.ok(seen.size > 1990, 'codes are not repeating');
  assert.match(randomToken(), /^[0-9a-f]{64}$/);
  assert.notEqual(randomToken(), randomToken());
});

test('timingSafeEqual: equal strings only; length mismatch and non-strings are false', () => {
  assert.equal(timingSafeEqual('abc', 'abc'), true);
  assert.equal(timingSafeEqual('abc', 'abd'), false);
  assert.equal(timingSafeEqual('abc', 'abcd'), false);
  assert.equal(timingSafeEqual(null, null), false);
  assert.equal(timingSafeEqual(undefined, 'x'), false);
  assert.equal(timingSafeEqual('', ''), true);
});

test('isValidEmail accepts normal addresses and rejects spaces / missing parts', () => {
  for (const ok of ['a@b.co', 'first.last+tag@sub.example.org']) assert.ok(isValidEmail(ok), ok);
  for (const bad of ['', 'a@b', '@b.co', 'a@.co ', 'a b@c.co', 'a@@b.co']) assert.ok(!isValidEmail(bad), bad);
});

test('planFromSubscription: free without a sub or with a non-paying status', () => {
  assert.equal(planFromSubscription(null), PLANS.free);
  for (const status of ['canceled', 'incomplete', 'incomplete_expired', 'unpaid', 'paused', '', undefined]) {
    assert.equal(planFromSubscription({ status, current_period_end: Date.now() + 1e9 }), PLANS.free, String(status));
  }
});

test('planFromSubscription: active/trialing/past_due are Pro; 3-day grace after period end, then free', () => {
  const now = 1_800_000_000_000;
  const DAY = 86400_000;
  for (const status of ['active', 'trialing', 'past_due']) {
    assert.equal(planFromSubscription({ status, current_period_end: now + DAY }, now), PLANS.pro, status);
  }
  assert.equal(planFromSubscription({ status: 'active', current_period_end: now - 3 * DAY }, now), PLANS.pro, 'grace edge');
  assert.equal(planFromSubscription({ status: 'active', current_period_end: now - 3 * DAY - 1 }, now), PLANS.free, 'past grace');
  assert.equal(planFromSubscription({ status: 'active', current_period_end: null }, now), PLANS.pro, 'no period end → stays Pro');
});

test('plans: every free TTL is also a Pro TTL and Pro limits are strictly looser', () => {
  for (const t of PLANS.free.ttls) assert.ok(PLANS.pro.ttls.includes(t), t);
  assert.ok(PLANS.pro.maxBytes > PLANS.free.maxBytes);
  assert.ok(PLANS.pro.maxViews > PLANS.free.maxViews);
  assert.equal(PLANS.free.burnAfterReading, true, 'burn-after-reading stays free');
});
