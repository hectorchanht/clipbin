// Images + tip-jar seam suite (coverage burn 2026-12-07): the R2-backed
// image endpoints and the Gumroad tip verifier, against the REAL Pages
// Function handlers. R2 and Gumroad are in-memory fakes; nothing leaves
// the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/http.mjs';
import { onRequestGet as listImages, onRequestPost as uploadImage } from '../functions/api/images.js';
import { onRequestDelete as deleteImage } from '../functions/api/images/[id].js';
import { onRequestGet as imageFile } from '../functions/api/images/[id]/file.js';
import { onRequestPost as verifyTip } from '../functions/api/verify-tip.js';
import { purgeDeleted } from '../functions/_softdelete.js';

function fakeR2() {
  const store = new Map();
  return {
    store,
    async put(key, stream, opts) {
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      store.set(key, { bytes, contentType: opts?.httpMetadata?.contentType });
    },
    async get(key) {
      const o = store.get(key);
      if (!o) return null;
      return {
        body: o.bytes,
        writeHttpMetadata(h) { if (o.contentType) h.set('Content-Type', o.contentType); },
      };
    },
    async delete(key) { store.delete(key); },
  };
}

async function upload(h, cookie, { name = 'pic.png', type = 'image/png', bytes = new Uint8Array([1, 2, 3]), width, height } = {}) {
  const form = new FormData();
  form.set('file', new File([bytes], name, { type }));
  if (width !== undefined) form.set('width', String(width));
  if (height !== undefined) form.set('height', String(height));
  const headers = { 'CF-Connecting-IP': '198.51.100.9' };
  if (cookie) headers.Cookie = cookie;
  const request = new Request('https://clipbin.test/api/images', { method: 'POST', body: form, headers });
  const res = await uploadImage({ request, env: h.env, params: {} });
  return { status: res.status, data: await res.json() };
}

test('images: every endpoint is 401 without a session', async () => {
  const h = harness({ IMAGES: fakeR2() });
  assert.equal((await h.call(listImages, {})).status, 401);
  assert.equal((await upload(h, null)).status, 401);
  assert.equal((await h.call(deleteImage, { method: 'DELETE', params: { id: '1' } })).status, 401);
  assert.equal((await h.call(imageFile, { params: { id: '1' } })).status, 401);
});

test('images: upload stores bytes in R2 under the user prefix; list and file serve them back', async () => {
  const IMAGES = fakeR2();
  const h = harness({ IMAGES });
  const u = await h.signIn();
  const up = await upload(h, u.cookie, { name: 'Shot.PNG', bytes: new Uint8Array([9, 8, 7, 6]), width: 640, height: 480 });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal(up.data.url, `/api/images/${up.data.id}/file`);

  const row = h.db._raw.prepare('SELECT * FROM images WHERE id = ?').get(up.data.id);
  assert.ok(row.r2_key.startsWith(`${u.id}/`), 'key is namespaced by user');
  assert.match(row.r2_key, /\.png$/, 'extension lower-cased');
  assert.equal(row.size_bytes, 4);
  assert.equal(row.width, 640);
  assert.equal(row.height, 480);
  assert.deepEqual([...IMAGES.store.get(row.r2_key).bytes], [9, 8, 7, 6]);

  const l = await h.call(listImages, { cookie: u.cookie });
  assert.equal(l.data.items.length, 1);
  assert.equal(l.data.items[0].url, up.data.url);
  assert.equal(l.data.items[0].r2_key, undefined, 'R2 key is never exposed');

  const request = new Request(`https://clipbin.test${up.data.url}`, { headers: { Cookie: u.cookie } });
  const f = await imageFile({ request, env: h.env, params: { id: String(up.data.id) } });
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'image/png');
  assert.match(f.headers.get('cache-control'), /^private/);
  assert.deepEqual([...new Uint8Array(await f.arrayBuffer())], [9, 8, 7, 6]);
});

test('images: non-image and >10MB uploads are refused and nothing is stored', async () => {
  const IMAGES = fakeR2();
  const h = harness({ IMAGES });
  const u = await h.signIn();
  assert.equal((await upload(h, u.cookie, { name: 'a.txt', type: 'text/plain' })).status, 400);
  const big = await upload(h, u.cookie, { bytes: new Uint8Array(10 * 1024 * 1024 + 1) });
  assert.equal(big.status, 400);
  assert.equal(IMAGES.store.size, 0);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM images').get().n, 0);
});

test('images: another user cannot list, fetch or delete my image', async () => {
  const IMAGES = fakeR2();
  const h = harness({ IMAGES });
  const ada = await h.signIn('ada@example.com');
  const bob = await h.signIn('bob@example.com');
  const { data: { id } } = await upload(h, ada.cookie);

  assert.equal((await h.call(listImages, { cookie: bob.cookie })).data.items.length, 0);
  const req = new Request(`https://clipbin.test/api/images/${id}/file`, { headers: { Cookie: bob.cookie } });
  assert.equal((await imageFile({ request: req, env: h.env, params: { id: String(id) } })).status, 404);
  assert.equal((await h.call(deleteImage, { method: 'DELETE', params: { id: String(id) }, cookie: bob.cookie })).status, 404);
  assert.equal(IMAGES.store.size, 1, 'R2 object survives');
});

test('images: delete soft-deletes (hidden from list + file, R2 kept); bad id 400; second delete 404; purge erases after 30 days', async () => {
  const IMAGES = fakeR2();
  const h = harness({ IMAGES });
  const u = await h.signIn();
  const { data: { id } } = await upload(h, u.cookie);
  const del = (x) => h.call(deleteImage, { method: 'DELETE', params: { id: String(x) }, cookie: u.cookie });
  assert.equal((await del('abc')).status, 400);
  assert.equal((await del(id)).status, 200);
  assert.equal((await h.call(listImages, { cookie: u.cookie })).data.items.length, 0, 'deleted image never lists');
  const req = new Request(`https://clipbin.test/api/images/${id}/file`, { headers: { Cookie: u.cookie } });
  assert.equal((await imageFile({ request: req, env: h.env, params: { id: String(id) } })).status, 404, 'deleted image file is 404');
  assert.equal(IMAGES.store.size, 1, 'R2 object kept inside the recovery window');
  assert.ok(h.db._raw.prepare('SELECT deleted_at FROM images WHERE id = ?').get(id).deleted_at, 'row stamped deleted_at');
  assert.equal((await del(id)).status, 404);

  await purgeDeleted(h.env, Date.now() + 29 * 86400_000);
  assert.equal(IMAGES.store.size, 1, 'not purged before 30 days');
  await purgeDeleted(h.env, Date.now() + 31 * 86400_000);
  assert.equal(IMAGES.store.size, 0, 'R2 object purged after 30 days');
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM images').get().n, 0, 'row purged after 30 days');
});

test('images: list pages newest first with lookahead, pageSize clamped to 48', async () => {
  const h = harness({ IMAGES: fakeR2() });
  const u = await h.signIn();
  for (let i = 0; i < 13; i++) await upload(h, u.cookie);
  const p1 = await h.call(listImages, { path: '/api/images', cookie: u.cookie });
  assert.equal(p1.data.items.length, 12, 'default 12');
  assert.equal(p1.data.hasMore, true);
  assert.ok(p1.data.items[0].id > p1.data.items[1].id);
  const p2 = await h.call(listImages, { path: '/api/images?page=2', cookie: u.cookie });
  assert.equal(p2.data.items.length, 1);
  assert.equal(p2.data.hasMore, false);
  const all = await h.call(listImages, { path: '/api/images?pageSize=500', cookie: u.cookie });
  assert.equal(all.data.items.length, 13);
});

// ---- verify-tip (Gumroad) ----

function withGumroad(answer) {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.gumroad.com/v2/licenses/verify');
    seen.push(Object.fromEntries(new URLSearchParams(init.body)));
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer), { status: answer.success ? 200 : 404 });
  };
  return seen;
}
const tip = (h, body) => h.call(verifyTip, { method: 'POST', path: '/api/verify-tip', body });

test('verify-tip: valid Gumroad license → ok; product permalink and key are sent', async () => {
  const h = harness();
  const seen = withGumroad({ success: true, purchase: {} });
  const r = await tip(h, { licenseKey: '  KEY-123  ' });
  assert.deepEqual(r.data, { ok: true });
  assert.deepEqual(seen[0], { product_permalink: 'clipbin-tip', license_key: 'KEY-123' });
});

test('verify-tip: refunded, chargebacked, unknown or network failure all fail closed', async () => {
  const h = harness();
  for (const answer of [
    { success: true, purchase: { refunded: true } },
    { success: true, purchase: { chargebacked: true } },
    { success: false, message: 'That license does not exist' },
    new Error('network down'),
  ]) {
    withGumroad(answer);
    assert.deepEqual((await tip(h, { licenseKey: 'K' })).data, { ok: false }, JSON.stringify(String(answer.message ?? answer)));
  }
});

test('verify-tip: bad input never reaches Gumroad', async () => {
  const h = harness();
  const seen = withGumroad({ success: true, purchase: {} });
  for (const body of [{}, { licenseKey: '' }, { licenseKey: '   ' }, { licenseKey: 42 }, { licenseKey: 'x'.repeat(201) }]) {
    assert.deepEqual((await tip(h, body)).data, { ok: false });
  }
  assert.deepEqual((await h.call(verifyTip, { method: 'POST', raw: 'nope' })).data, { ok: false });
  assert.equal(seen.length, 0);
});

test('verify-tip: rate limited to 10 attempts per minute per IP', async () => {
  const h = harness();
  const seen = withGumroad({ success: true, purchase: {} });
  const fromIp = () => h.call(verifyTip, { method: 'POST', body: { licenseKey: 'K' }, headers: { 'CF-Connecting-IP': '203.0.113.50' } });
  for (let i = 0; i < 10; i++) assert.deepEqual((await fromIp()).data, { ok: true });
  assert.deepEqual((await fromIp()).data, { ok: false }, '11th attempt refused');
  assert.equal(seen.length, 10, 'the refused attempt never calls Gumroad');
});
