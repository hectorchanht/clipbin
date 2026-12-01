/**
 * End-to-end encryption for share links (Web Crypto, no dependency).
 *
 * The sender's browser makes a fresh 256-bit AES-GCM key per link,
 * encrypts the clip, and uploads ONLY the ciphertext. The key goes into
 * the link's #fragment — browsers never send the fragment to a server,
 * so Clipbin's API, D1 and Cloudflare only ever hold ciphertext.
 *
 * Wire format (base64url, no padding): iv(12 bytes) || AES-GCM(ciphertext+tag)
 * Plaintext: JSON { v: 1, text }.
 * Link: https://clipbin.lol/s#<shareId>.<key>
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64url(bytes) {
  let s = '';
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const importKey = (raw, usage) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [usage]);

/** Encrypt text with a fresh key. Returns { ciphertext, key } (both base64url). */
export async function encryptText(text) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(raw, 'encrypt'), enc.encode(JSON.stringify({ v: 1, text })))
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return { ciphertext: toB64url(out), key: toB64url(raw) };
}

/** Decrypt; throws if the key is wrong or the ciphertext was altered (GCM auth). */
export async function decryptText(ciphertext, key) {
  const raw = fromB64url(key);
  if (raw.length !== 32) throw new Error('bad key');
  const data = fromB64url(ciphertext);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, await importKey(raw, 'decrypt'), data.slice(12));
  const obj = JSON.parse(dec.decode(pt));
  if (obj?.v !== 1 || typeof obj.text !== 'string') throw new Error('unknown format');
  return obj.text;
}

export const buildShareUrl = (origin, id, key) => `${origin}/s#${id}.${key}`;

/** Parse "#<id>.<key>" → { id, key } or null. */
export function parseShareHash(hash) {
  const m = /^#?([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(hash || '');
  return m ? { id: m[1], key: m[2] } : null;
}
