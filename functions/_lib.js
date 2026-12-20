/**
 * Shared helpers for the Clipbin Pages Functions backend.
 * Auth model: passwordless magic links. Sessions are opaque random tokens
 * (SHA-256 hashed at rest) in D1, carried in an httpOnly cookie.
 * (Files/dirs starting with `_` are not routed by Pages Functions.)
 */
import { buildSignInEmail } from '@dawn-studio/auth';
import { ensureSoftDelete } from './_schema.js';

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

export const bad = (message, status = 400) => json({ error: message }, status);

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Uniform 6-digit sign-in code (rejection sampling, no modulo bias —
 * mirrors @dawn-studio/auth's randomCode). The code is the second
 * credential on a magic_tokens row: typed into the app itself, it
 * signs in whichever context the user is in (browser tab or the
 * installed home-screen app, whose cookie jar is isolated from the
 * browser's — a magic link alone can never reach it).
 */
export function randomCode(length = 6) {
  const min = 10 ** (length - 1);
  const range = 9 * min;
  const limit = 4294967296 - (4294967296 % range);
  const b = new Uint32Array(1);
  do {
    crypto.getRandomValues(b);
  } while (b[0] >= limit);
  return String(min + (b[0] % range));
}

/** Constant-time equality for credential hashes (same length inputs). */
export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function getSessionToken(request) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)clipbin_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Returns { id, email } for a valid session, else null. */
export async function requireUser(context) {
  const { request, env } = context;
  const token = getSessionToken(request);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const hash = await sha256hex('session:' + token);
  await ensureSoftDelete(env);
  const row = await env.DB.prepare(
    'SELECT s.user_id AS id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.deleted_at IS NULL'
  )
    .bind(hash, Date.now())
    .first();
  return row ? { id: row.id, email: row.email } : null;
}

/**
 * The one session-issuing path: find-or-create the user for an email
 * and insert a 30-day session row. Both sign-in credentials (magic
 * link in verify.js, 6-digit code in verify-code.js) land here, so
 * the session a user gets never depends on which door they used.
 * Returns { user, sessionToken } — the raw token goes in the cookie,
 * only its hash rests in D1.
 */
export async function createSessionForEmail(env, email) {
  let user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?')
    .bind(email)
    .first();
  if (!user) {
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO users (id, email) VALUES (?, ?)').bind(id, email).run();
    user = { id, email };
  }
  const sessionToken = randomToken(32);
  const sessionHash = await sha256hex('session:' + sessionToken);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(sessionHash, user.id, Date.now() + 30 * 24 * 3600 * 1000)
    .run();
  return { user, sessionToken };
}

export function setSessionCookie(token) {
  return [
    `clipbin_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    `Max-Age=${30 * 24 * 3600}`,
  ].join('; ');
}

export function clearSessionCookie() {
  return 'clipbin_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
}

/** Fixed-window rate limiter backed by D1. Returns true when allowed. */
export async function rateLimit(env, key, max, windowMs) {
  const now = Date.now();
  const row = await env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?')
    .bind(key)
    .first();
  if (!row || now - row.window_start > windowMs) {
    await env.DB.prepare('INSERT OR REPLACE INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)')
      .bind(key, now)
      .run();
    return true;
  }
  if (row.count >= max) return false;
  await env.DB.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return true;
}

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function sendSignInEmail(env, to, link, code) {
  // Default From: Clipbin sends from its OWN domain (standing rule, Hector
  // 2026-10-20: every app sends from its own domain). clipbin.lol is verified
  // in the realufo Resend account; the sending key + this From both live on
  // the Pages project. env.MAGIC_LINK_FROM still overrides when set.
  const from = env.MAGIC_LINK_FROM || 'Clipbin <login@clipbin.lol>';
  // The united Dawn sign-in template (@dawn-studio/auth buildSignInEmail):
  // subject leads with the code, code big in a box first, table pill CTA
  // button for the link below, formal footer, html + text. One email, both
  // credentials — the button signs in the browser, the code signs in the
  // app it is typed into (incl. the installed home-screen app).
  const mail = buildSignInEmail({
    appName: 'Clipbin',
    domain: 'clipbin.lol',
    brandColor: '#047857',
    link,
    code,
    toEmail: to,
    ttlMs: 15 * 60 * 1000,
    maxAttempts: 5,
  });
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Email send failed: HTTP ${res.status} ${t.slice(0, 200)}`);
  }
}
