import {
  bad,
  clientIp,
  isValidEmail,
  json,
  randomCode,
  randomToken,
  rateLimit,
  sendSignInEmail,
  sha256hex,
} from '../../_lib.js';

/**
 * POST /api/auth/magic-link  { email }
 * Creates ONE login intent — a single-use 15-minute magic link AND a
 * 6-digit code on the same magic_tokens row (Dawn APP AUTH STANDARD,
 * 2026-10-20) — and emails both via Resend in the united template.
 * The link signs in the browser that opens it; the code signs in
 * whichever app it is typed into, which is the only door that reaches
 * the installed home-screen app (isolated cookie jar). Either
 * credential burns the row, so using one kills the other.
 * Rate limits are ours now: 3 per email / 10 min, 10 per IP / 10 min.
 */
export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('Invalid JSON.');
  }
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return bad('Enter a valid email address.');

  const ip = clientIp(request);
  const [okEmail, okIp] = await Promise.all([
    rateLimit(env, `ml:email:${email}`, 3, 10 * 60 * 1000),
    rateLimit(env, `ml:ip:${ip}`, 10, 10 * 60 * 1000),
  ]);
  if (!okEmail || !okIp) {
    return bad('Too many requests — please wait a few minutes and try again.', 429);
  }

  if (!env.RESEND_API_KEY) {
    return bad('Email sending is not configured.', 500);
  }

  const token = randomToken(32);
  const tokenHash = await sha256hex('magic:' + token);
  // The second credential for this intent, stored only as
  // sha256('code:' + code) — the @dawn-studio/auth binding format;
  // the raw code exists solely in the email.
  const code = randomCode(6);
  const codeHash = await sha256hex('code:' + code);
  const expiresAt = Date.now() + 15 * 60 * 1000;
  await env.DB.prepare(
    'INSERT INTO magic_tokens (token_hash, email, expires_at, code_hash) VALUES (?, ?, ?, ?)'
  )
    .bind(tokenHash, email, expiresAt, codeHash)
    .run();

  const origin = new URL(request.url).origin;
  const link = `${origin}/?magic=${token}`;
  try {
    await sendSignInEmail(env, email, link, code);
  } catch (e) {
    await env.DB.prepare('DELETE FROM magic_tokens WHERE token_hash = ?').bind(tokenHash).run();
    return bad('Could not send the email. Please try again later.', 500);
  }
  return json({ ok: true });
}
