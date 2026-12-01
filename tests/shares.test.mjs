// Share-link seam suite (2026-12-01): the encrypted, expiring share
// links, exercised against the REAL Pages Function handlers. Each test
// names the promise it guards; breaking that promise fails the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness, fakeCiphertext } from './helpers/http.mjs';
import { onRequestPost as create, onRequestGet as listMine } from '../functions/api/shares.js';
import { onRequestGet as meta, onRequestPost as open, onRequestDelete as revoke } from '../functions/api/shares/[id].js';
import { SCHEMA_STATEMENTS, ensureSchema } from '../functions/_schema.js';

const mk = (h, body, opts = {}) => h.call(create, { method: 'POST', path: '/api/shares', body, ...opts });
const openIt = (h, id) => h.call(open, { method: 'POST', path: `/api/shares/${id}`, params: { id } });

test('create → open round-trips the ciphertext; the server stores only what it was given', async () => {
  const h = harness();
  const ct = fakeCiphertext(80);
  const r = await mk(h, { ciphertext: ct, ttl: '1h' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const row = h.db._raw.prepare('SELECT * FROM shares WHERE id = ?').get(r.data.id);
  assert.equal(row.ciphertext, ct);
  assert.deepEqual(
    Object.keys(row).sort(),
    ['ciphertext', 'created_at', 'delete_hash', 'expires_at', 'id', 'max_views', 'owner_id', 'size_bytes', 'views'],
    'no plaintext or key column exists'
  );
  assert.notEqual(row.delete_hash, r.data.deleteToken, 'delete token is stored hashed');
  const o = await openIt(h, r.data.id);
  assert.equal(o.status, 200);
  assert.equal(o.data.ciphertext, ct);
  assert.equal(o.data.viewsLeft, null);
});

test('GET metadata never returns ciphertext and never counts a view (link previews cannot burn a link)', async () => {
  const h = harness();
  const r = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h', maxViews: 1 });
  for (let i = 0; i < 3; i++) {
    const m = await h.call(meta, { path: `/api/shares/${r.data.id}`, params: { id: r.data.id } });
    assert.equal(m.status, 200);
    assert.equal(m.data.ciphertext, undefined);
    assert.equal(m.data.views, 0);
  }
  assert.equal((await openIt(h, r.data.id)).status, 200);
});

test('burn after reading: second open is 404 and the row is deleted', async () => {
  const h = harness();
  const r = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1d', maxViews: 1 });
  const first = await openIt(h, r.data.id);
  assert.equal(first.status, 200);
  assert.equal(first.data.viewsLeft, 0);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM shares').get().n, 0, 'ciphertext gone from D1');
  const second = await openIt(h, r.data.id);
  assert.equal(second.status, 404);
  assert.equal(second.data.code, 'gone');
});

test('burn after reading holds under a race: simultaneous opens of a 1-view link → exactly one wins', async () => {
  const h = harness();
  const r = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h', maxViews: 1 });
  const results = await Promise.all([openIt(h, r.data.id), openIt(h, r.data.id), openIt(h, r.data.id)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 404, 404]);
});

test('expired links answer 404 on GET and POST and the ciphertext is purged', async () => {
  const h = harness();
  const r = await mk(h, { ciphertext: fakeCiphertext(), ttl: '10m' });
  h.db._raw.prepare('UPDATE shares SET expires_at = ? WHERE id = ?').run(Date.now() - 1, r.data.id);
  assert.equal((await h.call(meta, { params: { id: r.data.id } })).status, 404);
  assert.equal((await openIt(h, r.data.id)).status, 404);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM shares').get().n, 0);
});

test('creating a link sweeps other expired rows', async () => {
  const h = harness();
  const a = await mk(h, { ciphertext: fakeCiphertext(), ttl: '10m' });
  h.db._raw.prepare('UPDATE shares SET expires_at = 1 WHERE id = ?').run(a.data.id);
  await mk(h, { ciphertext: fakeCiphertext(), ttl: '10m' });
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM shares WHERE id = ?').get(a.data.id).n, 0);
});

test('free plan: 7d/30d expiry, view limits >1 and >64 KB are refused with pro_required/too_large', async () => {
  const h = harness();
  for (const ttl of ['7d', '30d']) {
    const r = await mk(h, { ciphertext: fakeCiphertext(), ttl });
    assert.equal(r.status, 402, ttl);
    assert.equal(r.data.code, 'pro_required');
  }
  const v = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h', maxViews: 5 });
  assert.equal(v.status, 402);
  const big = await mk(h, { ciphertext: fakeCiphertext(64 * 1024 + 1), ttl: '1h' });
  assert.equal(big.status, 413);
  assert.equal(big.data.code, 'too_large');
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM shares').get().n, 0);
});

test('Pro plan: 30d expiry, 5-view limit and 1 MB are allowed; an expired subscription falls back to free', async () => {
  const h = harness();
  const u = await h.signIn();
  h.makePro(u.id);
  const r = await mk(h, { ciphertext: fakeCiphertext(512 * 1024), ttl: '30d', maxViews: 5 }, { cookie: u.cookie });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.expiresAt - Date.now() > 29 * 86400_000);
  for (let i = 4; i >= 0; i--) assert.equal((await openIt(h, r.data.id)).data.viewsLeft, i);
  assert.equal((await openIt(h, r.data.id)).status, 404, '6th view refused');

  const lapsed = await h.signIn('old@example.com');
  h.makePro(lapsed.id, Date.now() - 10 * 86400_000);
  const r2 = await mk(h, { ciphertext: fakeCiphertext(), ttl: '30d' }, { cookie: lapsed.cookie });
  assert.equal(r2.status, 402, 'lapsed Pro is free');
});

test('bad input is refused: non-base64url ciphertext, unknown ttl, bad maxViews, bad id', async () => {
  const h = harness();
  assert.equal((await mk(h, { ciphertext: 'not base64 !!', ttl: '1h' })).status, 400);
  assert.equal((await mk(h, { ciphertext: fakeCiphertext(), ttl: '99y' })).status, 400);
  assert.equal((await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h', maxViews: 0 })).status, 400);
  assert.equal((await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h', maxViews: 1.5 })).status, 400);
  assert.equal((await openIt(h, "x' OR 1=1 --")).status, 404);
});

test('revoke: by delete token (signed out) or by owner; anyone else gets 403', async () => {
  const h = harness();
  const anon = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h' });
  const wrong = await h.call(revoke, { method: 'DELETE', params: { id: anon.data.id }, headers: { 'X-Delete-Token': 'nope' } });
  assert.equal(wrong.status, 403);
  const right = await h.call(revoke, { method: 'DELETE', params: { id: anon.data.id }, headers: { 'X-Delete-Token': anon.data.deleteToken } });
  assert.equal(right.status, 200);
  assert.equal((await openIt(h, anon.data.id)).status, 404);

  const owner = await h.signIn();
  const other = await h.signIn('eve@example.com');
  const mine = await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h' }, { cookie: owner.cookie });
  assert.equal((await h.call(revoke, { method: 'DELETE', params: { id: mine.data.id }, cookie: other.cookie })).status, 403);
  assert.equal((await h.call(revoke, { method: 'DELETE', params: { id: mine.data.id }, cookie: owner.cookie })).status, 200);
});

test('GET /api/shares lists only the caller\'s live links, without ciphertext', async () => {
  const h = harness();
  const a = await h.signIn();
  const b = await h.signIn('bob@example.com');
  await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h' }, { cookie: a.cookie });
  await mk(h, { ciphertext: fakeCiphertext(), ttl: '1h' }, { cookie: b.cookie });
  const r = await h.call(listMine, { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.shares.length, 1);
  assert.equal(r.data.shares[0].ciphertext, undefined);
  assert.equal((await h.call(listMine, {})).status, 401);
});

test('anonymous creation is rate limited per IP (20/hour)', async () => {
  const h = harness();
  const headers = { 'CF-Connecting-IP': '203.0.113.9' };
  for (let i = 0; i < 20; i++) assert.equal((await mk(h, { ciphertext: fakeCiphertext(), ttl: '10m' }, { headers })).status, 201);
  const r = await mk(h, { ciphertext: fakeCiphertext(), ttl: '10m' }, { headers });
  assert.equal(r.status, 429);
});

test('runtime schema == migration 0003, and ensureSchema works on a database without it', async () => {
  const norm = (s) => s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
  const file = norm(readFileSync(new URL('../d1/migrations/0003_shares_billing.sql', import.meta.url), 'utf8'));
  const runtime = norm(SCHEMA_STATEMENTS.map((s) => s + ';').join(' '));
  assert.equal(runtime, file, 'functions/_schema.js drifted from d1/migrations/0003_shares_billing.sql');

  // A production DB that never had 0003 pasted into the console.
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  const db = { prepare: (sql) => ({ bind: () => ({}), run: async () => raw.exec(sql) }) };
  await ensureSchema({ DB: db });
  await ensureSchema({ DB: db }); // memoised + idempotent
  const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(tables, ['shares', 'stripe_events', 'subscriptions']);
});
