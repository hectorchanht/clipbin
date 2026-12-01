// Shared harness for the share-link and billing suites: real handlers,
// node:sqlite D1 with the real migrations, and a signed-in user made the
// same way the app makes one (a hashed session row + cookie).
import { createTestDb } from './d1.mjs';

export async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function harness(extraEnv = {}) {
  const db = createTestDb();
  const env = { DB: db, ...extraEnv };
  let ip = 0;
  async function call(handler, { method = 'GET', path = '/', body, raw, headers = {}, params = {}, cookie } = {}) {
    const init = {
      method,
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': `198.51.100.${(ip++ % 250) + 1}`, ...headers },
    };
    if (cookie) init.headers.Cookie = cookie;
    if (raw !== undefined) init.body = raw;
    else if (body !== undefined) init.body = JSON.stringify(body);
    const request = new Request(`https://clipbin.test${path}`, init);
    const res = await handler({ request, env, params });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async function signIn(email = 'ada@example.com') {
    const id = crypto.randomUUID();
    db._raw.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, email);
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
    db._raw
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(await sha256hex('session:' + token), id, Date.now() + 3600_000);
    return { id, email, cookie: `clipbin_session=${token}` };
  }
  function makePro(userId, periodEnd = Date.now() + 30 * 86400_000) {
    db._raw
      .prepare('INSERT INTO subscriptions (user_id, status, current_period_end, stripe_customer_id, stripe_subscription_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, 'active', periodEnd, 'cus_test', 'sub_test', Date.now());
  }
  return { db, env, call, signIn, makePro };
}

/** A syntactically valid ciphertext of n chars (the server never decrypts). */
export const fakeCiphertext = (n = 64) => 'A'.repeat(n);
