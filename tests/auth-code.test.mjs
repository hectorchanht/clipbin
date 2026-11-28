// Sign-in code suite (2026-11-28): the 6-digit code leg of the Dawn
// APP AUTH STANDARD, exercised against the REAL function handlers
// with a node:sqlite D1 (real migrations) and a captured Resend
// payload — the code and token are read out of the email the handler
// actually built, never re-derived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './helpers/d1.mjs';
import { onRequestPost as magicLink } from '../functions/api/auth/magic-link.js';
import { onRequestPost as verifyLink } from '../functions/api/auth/verify.js';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code.js';
import { onRequestGet as session } from '../functions/api/auth/session.js';

function setup() {
  const db = createTestDb();
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      sent.push(JSON.parse(init.body));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected fetch in test: ${url}`);
  };
  const env = { DB: db, RESEND_API_KEY: 're_test_mock' };
  async function call(handler, p, body, headers = {}) {
    const request = new Request(`https://clipbin.test${p}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...headers },
      body: JSON.stringify(body),
    });
    const res = await handler({ request, env });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async function requestSignIn(email) {
    const res = await call(magicLink, '/api/auth/magic-link', { email });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const mail = sent[sent.length - 1];
    const code = /^Use code (\d{6}) to sign in to Clipbin$/.exec(mail.subject)?.[1];
    const token = /\?magic=([0-9a-f]{64})/.exec(mail.text)?.[1];
    assert.ok(code, 'email subject carries the code');
    assert.ok(token, 'email text carries the magic token');
    return { mail, code, token };
  }
  return { db, env, sent, call, requestSignIn };
}

test('request: one row carries both credentials; email is the united template', async () => {
  const h = setup();
  const before = Date.now();
  const { mail } = await h.requestSignIn('ada@example.com');
  const row = h.db._raw
    .prepare('SELECT * FROM magic_tokens WHERE email = ?')
    .get('ada@example.com');
  assert.ok(row.code_hash, 'code_hash stored');
  assert.equal(row.code_attempts, 0);
  assert.ok(row.expires_at - before >= 14 * 60 * 1000 && row.expires_at - before <= 16 * 60 * 1000, '15-min expiry');
  assert.equal(mail.from, 'Clipbin <login@clipbin.lol>');
  assert.ok(mail.html.includes('<table'), 'html has the table pill button');
  assert.ok(mail.html.includes('Clipbin · Dawn Studio · clipbin.lol'.replace(/·/g, '&middot;')) || mail.text.includes('Clipbin · Dawn Studio · clipbin.lol'), 'formal footer');
  assert.ok(mail.text.includes('Sign-in code:'), 'text fallback labels the code');
});

test('verify-code: happy path issues the shared session; /session accepts the cookie', async () => {
  const h = setup();
  const { code } = await h.requestSignIn('grace@example.com');
  const res = await h.call(verifyCode, '/api/auth/verify-code', { email: 'grace@example.com', code });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.email, 'grace@example.com');
  const cookie = res.headers.get('set-cookie');
  assert.ok(cookie?.startsWith('clipbin_session='), 'session cookie set in this context');
  const sres = await session({
    request: new Request('https://clipbin.test/api/auth/session', { headers: { cookie: cookie.split(';')[0] } }),
    env: h.env,
  });
  assert.equal(sres.status, 200);
  assert.equal((await sres.json()).user.email, 'grace@example.com');
});

test('verify-code: wrong code is a generic 401 and the right code still works after it', async () => {
  const h = setup();
  const { code } = await h.requestSignIn('hopper@example.com');
  const wrong = code === '000000' ? '111111' : '000000';
  const bad1 = await h.call(verifyCode, '/api/auth/verify-code', { email: 'hopper@example.com', code: wrong });
  assert.equal(bad1.status, 401);
  assert.deepEqual(bad1.data, { error: 'code not recognised' });
  const row = h.db._raw.prepare('SELECT code_attempts FROM magic_tokens WHERE email = ?').get('hopper@example.com');
  assert.equal(row.code_attempts, 1);
  const ok = await h.call(verifyCode, '/api/auth/verify-code', { email: 'hopper@example.com', code });
  assert.equal(ok.status, 200);
});

test('verify-code: single-use — the same code cannot sign in twice', async () => {
  const h = setup();
  const { code } = await h.requestSignIn('lovelace@example.com');
  const first = await h.call(verifyCode, '/api/auth/verify-code', { email: 'lovelace@example.com', code });
  assert.equal(first.status, 200);
  const second = await h.call(verifyCode, '/api/auth/verify-code', { email: 'lovelace@example.com', code });
  assert.equal(second.status, 401);
});

test('mutual burn: using the code kills the magic link', async () => {
  const h = setup();
  const { code, token } = await h.requestSignIn('turing@example.com');
  const viaCode = await h.call(verifyCode, '/api/auth/verify-code', { email: 'turing@example.com', code });
  assert.equal(viaCode.status, 200);
  const viaLink = await h.call(verifyLink, '/api/auth/verify', { token });
  assert.equal(viaLink.status, 400);
});

test('mutual burn: using the magic link kills the code', async () => {
  const h = setup();
  const { code, token } = await h.requestSignIn('curie@example.com');
  const viaLink = await h.call(verifyLink, '/api/auth/verify', { token });
  assert.equal(viaLink.status, 200);
  const viaCode = await h.call(verifyCode, '/api/auth/verify-code', { email: 'curie@example.com', code });
  assert.equal(viaCode.status, 401);
});

test('verify-code: five wrong attempts lock the row — even the right code then fails', async () => {
  const h = setup();
  const { code } = await h.requestSignIn('noether@example.com');
  const wrong = code === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i++) {
    const r = await h.call(verifyCode, '/api/auth/verify-code', { email: 'noether@example.com', code: wrong });
    assert.equal(r.status, 401);
  }
  const locked = await h.call(verifyCode, '/api/auth/verify-code', { email: 'noether@example.com', code });
  assert.equal(locked.status, 401);
  const row = h.db._raw.prepare('SELECT used FROM magic_tokens WHERE email = ?').get('noether@example.com');
  assert.equal(row.used, 1, 'lockout burns the row (link dies too)');
});

test('verify-code: malformed code is a 400; unknown email is the generic 401', async () => {
  const h = setup();
  const malformed = await h.call(verifyCode, '/api/auth/verify-code', { email: 'x@example.com', code: '12' });
  assert.equal(malformed.status, 400);
  const unknown = await h.call(verifyCode, '/api/auth/verify-code', { email: 'ghost@example.com', code: '123456' });
  assert.equal(unknown.status, 401);
  assert.deepEqual(unknown.data, { error: 'code not recognised' });
});

test('verify-code: an expired code is the generic 401', async () => {
  const h = setup();
  const { code } = await h.requestSignIn('old@example.com');
  h.db._raw.prepare('UPDATE magic_tokens SET expires_at = ? WHERE email = ?').run(Date.now() - 1000, 'old@example.com');
  const res = await h.call(verifyCode, '/api/auth/verify-code', { email: 'old@example.com', code });
  assert.equal(res.status, 401);
});
