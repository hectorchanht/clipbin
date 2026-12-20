/** Shared bits of the share-link API (not routed: leading underscore). */
import { randomToken } from './_lib.js';

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
// iv (12 bytes) + AES-GCM tag (16) at minimum, base64url, no padding.
export const CIPHERTEXT_RE = /^[A-Za-z0-9_-]{38,}$/;

/** 16 random bytes as base64url (22 chars) — unguessable share id. */
export function newShareId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const newDeleteToken = () => randomToken(24);

/**
 * Delete expired rows (bounded, so one request never does unbounded work).
 * hard-delete: expired share ciphertext must be gone, not hidden (see dawn-data.json)
 */
export async function sweepExpired(env, now = Date.now()) {
  await env.DB.prepare(
    'DELETE FROM shares WHERE id IN (SELECT id FROM shares WHERE expires_at <= ? LIMIT 200)'
  )
    .bind(now)
    .run();
}

export const NO_STORE = { 'Cache-Control': 'no-store' };
