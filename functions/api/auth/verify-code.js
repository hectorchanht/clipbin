import {
  bad,
  clientIp,
  createSessionForEmail,
  isValidEmail,
  json,
  rateLimit,
  setSessionCookie,
  sha256hex,
  timingSafeEqual,
} from '../../_lib.js';

/**
 * POST /api/auth/verify-code  { email, code }
 * The in-context sign-in door (Dawn APP AUTH STANDARD, 2026-10-20).
 * A magic link is redeemed in the default browser, but an installed
 * home-screen app lives in an isolated cookie/storage jar, so the
 * browser's session never reaches it. The 6-digit code minted by
 * /api/auth/magic-link on the SAME magic_tokens row completes inside
 * whichever context the user types it in, and the session cookie is
 * set THERE.
 *
 * Security shape (mirrors @dawn-studio/auth's verifyCode): the code
 * is looked up by EMAIL — the latest live intent — never by code
 * hash (a 6-digit space is enumerable; there is no code→row index to
 * scan). Stored only as sha256('code:' + code), compared in constant
 * time. It shares the link's 15-minute expiry, is single-use (the
 * row is marked used, which also kills the link), and locks after 5
 * wrong attempts — locking burns the row too. Guess-rate limits ride
 * on top: 10 per email / 10 min, 50 per IP / 10 min. Every refusal
 * past the format checks is the same generic 401: the answer never
 * says whether the email, the code, the expiry or the lock was why.
 */
const GENERIC = { error: 'code not recognised' };
const MAX_ATTEMPTS = 5;

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('Invalid request.');
  }
  const email = String(body.email || '').trim().toLowerCase();
  const code = String(body.code || '').trim();
  if (!isValidEmail(email)) return bad('Enter a valid email address.');
  if (!/^\d{6}$/.test(code)) return bad('Enter the 6-digit code from your email.');

  const ip = clientIp(request);
  const [okEmail, okIp] = await Promise.all([
    rateLimit(env, `vc:email:${email}`, 10, 10 * 60 * 1000),
    rateLimit(env, `vc:ip:${ip}`, 50, 10 * 60 * 1000),
  ]);
  if (!okEmail || !okIp) {
    return bad('Too many requests — please wait a few minutes and try again.', 429);
  }

  // Latest live intent for this email. used = 1 covers link-burned
  // rows too — either credential consumes the intent.
  const row = await env.DB.prepare(
    'SELECT token_hash, expires_at, code_hash, code_attempts FROM magic_tokens WHERE email = ? AND used = 0 AND code_hash IS NOT NULL ORDER BY rowid DESC LIMIT 1'
  )
    .bind(email)
    .first();
  if (!row || row.expires_at < Date.now()) return json(GENERIC, 401);
  if ((row.code_attempts || 0) >= MAX_ATTEMPTS) {
    // Locked: burn the row outright — the magic link on it dies too.
    await env.DB.prepare('UPDATE magic_tokens SET used = 1 WHERE token_hash = ?')
      .bind(row.token_hash)
      .run();
    return json(GENERIC, 401);
  }

  const guessHash = await sha256hex('code:' + code);
  if (!timingSafeEqual(guessHash, row.code_hash)) {
    await env.DB.prepare('UPDATE magic_tokens SET code_attempts = code_attempts + 1 WHERE token_hash = ?')
      .bind(row.token_hash)
      .run();
    return json(GENERIC, 401);
  }

  // Correct code — burn the intent (the link dies with it) and issue
  // the session through the one shared path.
  await env.DB.prepare('UPDATE magic_tokens SET used = 1 WHERE token_hash = ?')
    .bind(row.token_hash)
    .run();
  const { user, sessionToken } = await createSessionForEmail(env, email);

  return json({ user: { id: user.id, email: user.email } }, 200, {
    'Set-Cookie': setSessionCookie(sessionToken),
  });
}
