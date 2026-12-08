// Magic-link request + redeem suite (coverage burn 2026-12-08).
// Real handlers, node:sqlite D1 with the real migrations, Resend mocked
// at fetch. Covers what auth-code.test.mjs does not: the request
// endpoint's input checks, rate limits and send-failure cleanup, and the
// link leg's own refusals (bad format, expired, reused) plus user reuse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './helpers/d1.mjs';
import { onRequestPost as magicLink } from '../functions/api/auth/magic-link.js';
import { onRequestPost as verifyLink } from '../functions/api/auth/verify.js';

function setup({ resendStatus = 200, env: extraEnv = { RESEND_API_KEY: 're_test_mock' } } = {}) {
  const db = createTestDb();
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      sent.push(JSON.parse(init.body));
      return new Response(resendStatus === 200 ? '{}' : 'boom', { status: resendStatus });
    }
    throw new Error(`unexpected fetch in test: ${url}`);
  };
  const env = { DB: db, ...extraEnv };
  async function call(handler, p, body, { ip = '203.0.113.7', raw } = {}) {
    const request = new Request(`https://clipbin.test${p}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: raw !== undefined ? raw : JSON.stringify(body),
    });
    const res = await handler({ request, env });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  const tokens = () => db._raw.prepare('SELECT * FROM magic_tokens').all();
  const lastToken = () => /\?magic=([0-9a-f]{64})/.exec(sent[sent.length - 1].text)?.[1];
  return { db, env, sent, call, tokens, lastToken };
}

test('request: bad JSON and invalid emails are 400; nothing stored, nothing sent', async () => {
  const h = setup();
  assert.equal((await h.call(magicLink, '/api/auth/magic-link', null, { raw: '{nope' })).status, 400);
  for (const email of ['', 'no-at-sign', 'a@b', 'a b@c.d', undefined]) {
    const r = await h.call(magicLink, '/api/auth/magic-link', { email });
    assert.equal(r.status, 400, `email ${JSON.stringify(email)}`);
  }
  assert.equal(h.tokens().length, 0);
  assert.equal(h.sent.length, 0);
});

test('request: email is trimmed and lower-cased before it is stored and mailed', async () => {
  const h = setup();
  const r = await h.call(magicLink, '/api/auth/magic-link', { email: '  Ada@Example.COM ' });
  assert.equal(r.status, 200);
  assert.equal(h.tokens()[0].email, 'ada@example.com');
  assert.equal(h.sent[0].to, 'ada@example.com');
  assert.match(h.sent[0].text, /https:\/\/clipbin\.test\/\?magic=[0-9a-f]{64}/, 'link uses the request origin');
});

test('request: the raw token and code are never stored — only their hashes', async () => {
  const h = setup();
  await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  const token = h.lastToken();
  const code = /(\d{6})/.exec(h.sent[0].subject)[1];
  const row = JSON.stringify(h.tokens()[0]);
  assert.ok(!row.includes(token), 'raw token not at rest');
  assert.ok(!row.includes(`"${code}"`), 'raw code not at rest');
});

test('request: 3 per email per 10 min, then 429 and no further email', async () => {
  const h = setup();
  for (let i = 0; i < 3; i++) {
    const r = await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' }, { ip: `198.51.100.${i + 1}` });
    assert.equal(r.status, 200);
  }
  const blocked = await h.call(magicLink, '/api/auth/magic-link', { email: 'ADA@example.com' }, { ip: '198.51.100.99' });
  assert.equal(blocked.status, 429, 'case variant of the same email is the same bucket');
  assert.equal(h.sent.length, 3);
  assert.equal(h.tokens().length, 3);
});

test('request: 10 per IP per 10 min across different emails, then 429', async () => {
  const h = setup();
  for (let i = 0; i < 10; i++) {
    const r = await h.call(magicLink, '/api/auth/magic-link', { email: `u${i}@example.com` });
    assert.equal(r.status, 200);
  }
  const blocked = await h.call(magicLink, '/api/auth/magic-link', { email: 'u10@example.com' });
  assert.equal(blocked.status, 429);
  assert.equal(h.sent.length, 10);
  const other = await h.call(magicLink, '/api/auth/magic-link', { email: 'u10@example.com' }, { ip: '192.0.2.1' });
  assert.equal(other.status, 200, 'another IP is unaffected');
});

test('request: rate-limit window resets after 10 minutes', async () => {
  const h = setup();
  const realNow = Date.now;
  try {
    let now = realNow();
    Date.now = () => now;
    for (let i = 0; i < 3; i++) await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
    assert.equal((await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' })).status, 429);
    now += 10 * 60 * 1000 + 1;
    assert.equal((await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' })).status, 200);
  } finally {
    Date.now = realNow;
  }
});

test('request: no RESEND_API_KEY is a 500 and no credential row is left behind', async () => {
  const h = setup({ env: {} });
  const r = await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  assert.equal(r.status, 500);
  assert.equal(h.tokens().length, 0);
  assert.equal(h.sent.length, 0);
});

test('request: a Resend failure is a 500 and the row is deleted (no orphan live credential)', async () => {
  const h = setup({ resendStatus: 502 });
  const r = await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  assert.equal(r.status, 500);
  assert.equal(h.sent.length, 1, 'send was attempted');
  assert.equal(h.tokens().length, 0, 'row removed after failed send');
  assert.ok(!JSON.stringify(r.data).includes('boom'), 'provider error body not leaked to the client');
});

test('verify link: malformed token / bad JSON / unknown token are all 400', async () => {
  const h = setup();
  assert.equal((await h.call(verifyLink, '/api/auth/verify', null, { raw: 'x' })).status, 400);
  assert.equal((await h.call(verifyLink, '/api/auth/verify', { token: 'abc' })).status, 400);
  assert.equal((await h.call(verifyLink, '/api/auth/verify', { token: 'g'.repeat(64) })).status, 400);
  assert.equal((await h.call(verifyLink, '/api/auth/verify', { token: 'a'.repeat(64) })).status, 400);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('verify link: happy path sets a hardened 30-day cookie; the link is single-use', async () => {
  const h = setup();
  await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  const token = h.lastToken();
  const r = await h.call(verifyLink, '/api/auth/verify', { token });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.email, 'ada@example.com');
  const cookie = r.headers.get('Set-Cookie');
  assert.match(cookie, /^clipbin_session=[0-9a-f]{64};/);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${30 * 24 * 3600}`]) {
    assert.ok(cookie.includes(flag), `cookie has ${flag}`);
  }
  const again = await h.call(verifyLink, '/api/auth/verify', { token });
  assert.equal(again.status, 400, 'second use refused');
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
});

test('verify link: an expired link is refused and makes no session', async () => {
  const h = setup();
  await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  h.db._raw.prepare('UPDATE magic_tokens SET expires_at = ?').run(Date.now() - 1);
  const r = await h.call(verifyLink, '/api/auth/verify', { token: h.lastToken() });
  assert.equal(r.status, 400);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('verify link: a returning user keeps the same id (no duplicate account)', async () => {
  const h = setup();
  await h.call(magicLink, '/api/auth/magic-link', { email: 'ada@example.com' });
  const first = await h.call(verifyLink, '/api/auth/verify', { token: h.lastToken() });
  await h.call(magicLink, '/api/auth/magic-link', { email: 'Ada@Example.com' });
  const second = await h.call(verifyLink, '/api/auth/verify', { token: h.lastToken() });
  assert.equal(second.status, 200);
  assert.equal(second.data.user.id, first.data.user.id);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 2, 'one session per sign-in');
});
