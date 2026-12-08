// Client share-link flow (coverage burn 2026-12-08): the privacy
// promise is that the server only ever sees ciphertext — never the
// plaintext, never the key. These tests capture every request the
// client makes and check exactly that, then round-trip the link.
import { createShareLink, openShare } from './shares';
import { parseShareHash } from './shareCrypto';

let calls;
let stored;

beforeEach(() => {
  calls = [];
  stored = null;
  global.fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === '/api/shares' && init.method === 'POST') {
      stored = JSON.parse(init.body).ciphertext;
      return { ok: true, status: 200, json: async () => ({ id: 'abcDEF123456abcDEF1234', deleteToken: 'dt', expiresAt: 1 }) };
    }
    if (url === '/api/shares/abcDEF123456abcDEF1234' && init.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ciphertext: stored, viewsLeft: 0 }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  });
});

afterEach(() => {
  delete global.fetch;
});

const SECRET = 'hunter2 — 機密 🔑 token=sk_live_abc';

test('createShareLink uploads only ciphertext + options: no plaintext, no key on the wire', async () => {
  const res = await createShareLink(SECRET, { ttl: '1h', maxViews: 1 });
  expect(calls).toHaveLength(1);
  const body = JSON.parse(calls[0].init.body);
  expect(Object.keys(body).sort()).toEqual(['ciphertext', 'maxViews', 'ttl']);
  expect(body.ttl).toBe('1h');

  const key = new URL(res.url).hash.split('.').pop();
  const wire = calls[0].url + calls[0].init.body;
  expect(wire).not.toContain('hunter2');
  expect(wire).not.toContain('sk_live_abc');
  expect(wire).not.toContain(key);
});

test('the returned link keeps id and key in the fragment, on the current origin', async () => {
  const res = await createShareLink(SECRET, { ttl: '10m', maxViews: 1 });
  const u = new URL(res.url);
  expect(u.origin).toBe(window.location.origin);
  expect(u.search).toBe('');
  expect(u.hash).toContain('abcDEF123456abcDEF1234');
  expect(res.id).toBe('abcDEF123456abcDEF1234');
  expect(res.deleteToken).toBe('dt');
});

test('openShare consumes one view with POST and decrypts locally to the original text', async () => {
  const res = await createShareLink(SECRET, { ttl: '1h', maxViews: 1 });
  const parsed = parseShareHash(new URL(res.url).hash);
  const opened = await openShare(parsed.id, parsed.key);
  expect(opened.text).toBe(SECRET);
  const open = calls[1];
  expect(open.init.method).toBe('POST');
  expect(open.init.body).toBeUndefined();
  expect(open.url).not.toContain(parsed.key);
});

test('openShare with the wrong key rejects instead of returning garbage', async () => {
  await createShareLink(SECRET, { ttl: '1h', maxViews: 1 });
  const first = stored;
  const other = await createShareLink('other', { ttl: '1h', maxViews: 1 });
  stored = first;
  const wrongKey = parseShareHash(new URL(other.url).hash).key;
  await expect(openShare('abcDEF123456abcDEF1234', wrongKey)).rejects.toThrow();
});
