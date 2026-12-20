// Clips + settings + session seam suite (coverage burn 2026-12-07): the
// core signed-in data path, exercised against the REAL Pages Function
// handlers with node:sqlite D1 (real migrations). Each test names the
// promise it guards; the headline one is per-user isolation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, sha256hex } from './helpers/http.mjs';
import {
  onRequestGet as listClips,
  onRequestPost as postClip,
  onRequestDelete as resetAll,
} from '../functions/api/clips.js';
import { onRequestPatch as patchClip, onRequestDelete as deleteClip } from '../functions/api/clips/[id].js';
import { onRequestGet as getSettings, onRequestPut as putSettings } from '../functions/api/settings.js';
import { onRequestGet as session } from '../functions/api/auth/session.js';
import { onRequestPost as logout } from '../functions/api/auth/logout.js';
import { purgeDeleted } from '../functions/_softdelete.js';

const fakeR2 = () => {
  const store = new Map();
  return {
    store,
    async put(k, v) { store.set(k, v); },
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async delete(k) { store.delete(k); },
  };
};

const post = (h, cookie, val) => h.call(postClip, { method: 'POST', path: '/api/clips', body: { val }, cookie });
const list = (h, cookie, q = '') => h.call(listClips, { path: `/api/clips${q}`, cookie });

test('every clip/settings endpoint refuses a request with no session (401)', async () => {
  const h = harness();
  const calls = [
    [listClips, {}],
    [postClip, { method: 'POST', body: { val: 'x' } }],
    [resetAll, { method: 'DELETE' }],
    [patchClip, { method: 'PATCH', body: { val: 'x' }, params: { id: '1' } }],
    [deleteClip, { method: 'DELETE', params: { id: '1' } }],
    [getSettings, {}],
    [putSettings, { method: 'PUT', body: {} }],
  ];
  for (const [fn, opts] of calls) {
    assert.equal((await h.call(fn, opts)).status, 401, fn.name);
  }
  // A malformed or unknown cookie is the same as none.
  assert.equal((await list(h, 'clipbin_session=not-hex')).status, 401);
  assert.equal((await list(h, `clipbin_session=${'a'.repeat(64)}`)).status, 401);
});

test('post → list round-trips, trims, returns the new id, newest first', async () => {
  const h = harness();
  const u = await h.signIn();
  const a = await post(h, u.cookie, '  first  ');
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.ok(Number.isInteger(a.data.id) && a.data.id > 0, 'id is the inserted row id');
  await post(h, u.cookie, 'second');
  const r = await list(h, u.cookie);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items.map((c) => c.val), ['second', 'first']);
  assert.equal(r.data.items[1].id, a.data.id);
  assert.equal(r.data.hasMore, false);
});

test('post refuses empty / whitespace / bad JSON / >100k text, storing nothing', async () => {
  const h = harness();
  const u = await h.signIn();
  assert.equal((await post(h, u.cookie, '')).status, 400);
  assert.equal((await post(h, u.cookie, '   \n ')).status, 400);
  assert.equal((await post(h, u.cookie, undefined)).status, 400);
  assert.equal((await post(h, u.cookie, 'x'.repeat(100001))).status, 400);
  assert.equal((await post(h, u.cookie, 'x'.repeat(100000))).status, 200, '100k exactly is allowed');
  const bad = await h.call(postClip, { method: 'POST', raw: '{nope', cookie: u.cookie });
  assert.equal(bad.status, 400);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM clips').get().n, 1);
});

test('pagination: lookahead hasMore, no empty last page, pageSize clamped to 1..50', async () => {
  const h = harness();
  const u = await h.signIn();
  for (let i = 1; i <= 25; i++) await post(h, u.cookie, `c${i}`);
  const p1 = await list(h, u.cookie, '?page=1&pageSize=10');
  assert.equal(p1.data.items.length, 10);
  assert.equal(p1.data.items[0].val, 'c25');
  assert.equal(p1.data.hasMore, true);
  const p3 = await list(h, u.cookie, '?page=3&pageSize=10');
  assert.deepEqual(p3.data.items.map((c) => c.val), ['c5', 'c4', 'c3', 'c2', 'c1']);
  assert.equal(p3.data.hasMore, false);
  // Exactly-full last page must not claim a next page.
  const exact = await list(h, u.cookie, '?page=1&pageSize=25');
  assert.equal(exact.data.items.length, 25);
  assert.equal(exact.data.hasMore, false);
  assert.equal((await list(h, u.cookie, '?pageSize=999')).data.items.length, 25, 'clamped to 50 (all 25 fit)');
  assert.equal((await list(h, u.cookie, '?pageSize=0')).data.items.length, 10, '0 falls back to the default 10');
  assert.equal((await list(h, u.cookie, '?pageSize=-5')).data.items.length, 1, 'negatives clamp to 1');
  assert.equal((await list(h, u.cookie, '?page=-3&pageSize=10')).data.items[0].val, 'c25', 'bad page → page 1');
  assert.equal((await list(h, u.cookie, '?page=abc')).data.items[0].val, 'c25');
});

test('isolation: a user never sees, edits or deletes another user\'s clips', async () => {
  const h = harness();
  const ada = await h.signIn('ada@example.com');
  const bob = await h.signIn('bob@example.com');
  const { data: { id } } = await post(h, ada.cookie, 'ada secret');
  await post(h, bob.cookie, 'bob note');

  const bobList = await list(h, bob.cookie);
  assert.deepEqual(bobList.data.items.map((c) => c.val), ['bob note']);

  const p = await h.call(patchClip, { method: 'PATCH', body: { val: 'pwned' }, params: { id: String(id) }, cookie: bob.cookie });
  assert.equal(p.status, 404);
  const d = await h.call(deleteClip, { method: 'DELETE', params: { id: String(id) }, cookie: bob.cookie });
  assert.equal(d.status, 404);
  assert.equal(h.db._raw.prepare('SELECT val FROM clips WHERE id = ?').get(id).val, 'ada secret');
});

test('patch edits own clip (trimmed); validates id and text; unknown id is 404', async () => {
  const h = harness();
  const u = await h.signIn();
  const { data: { id } } = await post(h, u.cookie, 'old');
  const ok = await h.call(patchClip, { method: 'PATCH', body: { val: ' new ' }, params: { id: String(id) }, cookie: u.cookie });
  assert.equal(ok.status, 200);
  assert.equal((await list(h, u.cookie)).data.items[0].val, 'new');
  // Saving the same text again is still a success (row matched).
  const same = await h.call(patchClip, { method: 'PATCH', body: { val: 'new' }, params: { id: String(id) }, cookie: u.cookie });
  assert.equal(same.status, 200);

  for (const bad of ['0', '-1', '1.5', 'abc', '']) {
    const r = await h.call(patchClip, { method: 'PATCH', body: { val: 'x' }, params: { id: bad }, cookie: u.cookie });
    assert.equal(r.status, 400, `id ${JSON.stringify(bad)}`);
  }
  const empty = await h.call(patchClip, { method: 'PATCH', body: { val: '  ' }, params: { id: String(id) }, cookie: u.cookie });
  assert.equal(empty.status, 400);
  const tooLong = await h.call(patchClip, { method: 'PATCH', body: { val: 'x'.repeat(100001) }, params: { id: String(id) }, cookie: u.cookie });
  assert.equal(tooLong.status, 400);
  const missing = await h.call(patchClip, { method: 'PATCH', body: { val: 'x' }, params: { id: '99999' }, cookie: u.cookie });
  assert.equal(missing.status, 404);
  assert.equal((await list(h, u.cookie)).data.items[0].val, 'new');
});

test('delete removes own clip once; second delete is 404', async () => {
  const h = harness();
  const u = await h.signIn();
  const { data: { id } } = await post(h, u.cookie, 'bye');
  const del = (x) => h.call(deleteClip, { method: 'DELETE', params: { id: String(x) }, cookie: u.cookie });
  assert.equal((await del(id)).status, 200);
  assert.equal((await del(id)).status, 404);
  assert.equal((await h.call(deleteClip, { method: 'DELETE', params: { id: 'x' }, cookie: u.cookie })).status, 400);
  assert.equal((await list(h, u.cookie)).data.items.length, 0);
});

test('full reset soft-deletes the caller\'s clips, images and settings — and only theirs; the purge erases them after 30 days', async () => {
  const IMAGES = fakeR2();
  const h = harness({ IMAGES });
  const ada = await h.signIn('ada@example.com');
  const bob = await h.signIn('bob@example.com');
  for (const u of [ada, bob]) {
    await post(h, u.cookie, `${u.email} clip`);
    await h.call(putSettings, { method: 'PUT', body: { pageSize: 20 }, cookie: u.cookie });
    const key = `${u.id}/img.png`;
    IMAGES.store.set(key, 'bytes');
    h.db._raw.prepare('INSERT INTO images (user_id, r2_key, mime) VALUES (?, ?, ?)').run(u.id, key, 'image/png');
  }
  const r = await h.call(resetAll, { method: 'DELETE', cookie: ada.cookie });
  assert.equal(r.status, 200);
  const live = (t, id) => h.db._raw.prepare(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ? AND deleted_at IS NULL`).get(id).n;
  const kept = (t, id) => h.db._raw.prepare(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ? AND deleted_at IS NOT NULL`).get(id).n;
  for (const t of ['clips', 'images', 'settings']) {
    assert.equal(live(t, ada.id), 0, `ada ${t} gone from reads`);
    assert.equal(kept(t, ada.id), 1, `ada ${t} recoverable (soft-deleted)`);
    assert.equal(live(t, bob.id), 1, `bob ${t} untouched`);
  }
  assert.equal((await list(h, ada.cookie)).data.items.length, 0, 'reset clips never list');
  assert.deepEqual((await h.call(getSettings, { cookie: ada.cookie })).data, { settings: {} }, 'reset settings read as defaults');
  assert.equal(IMAGES.store.has(`${ada.id}/img.png`), true, 'ada R2 object kept inside the recovery window');

  await purgeDeleted(h.env, Date.now() + 31 * 86400_000);
  for (const t of ['clips', 'images', 'settings']) {
    assert.equal(kept(t, ada.id), 0, `ada ${t} purged after the window`);
    assert.equal(live(t, bob.id), 1, `bob ${t} survives the purge`);
  }
  assert.equal(IMAGES.store.has(`${ada.id}/img.png`), false, 'ada R2 object purged');
  assert.equal(IMAGES.store.has(`${bob.id}/img.png`), true, 'bob R2 object kept');
});

test('settings: GET defaults to {}; PUT keeps only known keys and upserts', async () => {
  const h = harness();
  const u = await h.signIn();
  const get = () => h.call(getSettings, { cookie: u.cookie });
  assert.deepEqual((await get()).data, { settings: {} });

  const put = (body) => h.call(putSettings, { method: 'PUT', body, cookie: u.cookie });
  assert.equal((await put({ pageSize: 20, currentPage: 2, id: 'evil', __proto__x: 1, isEditing: true })).status, 200);
  assert.deepEqual((await get()).data.settings, { currentPage: 2, pageSize: 20, isEditing: true });

  // Second PUT replaces (upsert), it does not merge or duplicate.
  await put({ pageSize: 5 });
  assert.deepEqual((await get()).data.settings, { pageSize: 5 });
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM settings').get().n, 1);

  assert.equal((await h.call(putSettings, { method: 'PUT', raw: 'nope', cookie: u.cookie })).status, 400);
});

test('settings: a corrupt stored row reads back as {} instead of a 500', async () => {
  const h = harness();
  const u = await h.signIn();
  h.db._raw.prepare('INSERT INTO settings (user_id, data) VALUES (?, ?)').run(u.id, '{broken');
  const r = await h.call(getSettings, { cookie: u.cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.settings, {});
});

test('session: expired session is 401; logout deletes the row and clears the cookie', async () => {
  const h = harness();
  const u = await h.signIn();
  assert.equal((await h.call(session, { cookie: u.cookie })).data.user.email, u.email);

  const out = await h.call(logout, { method: 'POST', cookie: u.cookie });
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie'), /clipbin_session=;.*Max-Age=0/);
  assert.equal((await h.call(session, { cookie: u.cookie })).status, 401, 'old cookie is dead');
  assert.equal((await list(h, u.cookie)).status, 401);

  // A session past expires_at no longer authenticates.
  const v = await h.signIn('old@example.com');
  const token = v.cookie.split('=')[1];
  h.db._raw.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
    .run(Date.now() - 1, await sha256hex('session:' + token));
  assert.equal((await h.call(session, { cookie: v.cookie })).status, 401);
  // Logout without a cookie is still a clean 200.
  assert.equal((await h.call(logout, { method: 'POST' })).status, 200);
});
