import { bad, clientIp, json, rateLimit, requireUser, sha256hex } from '../_lib.js';
import { getPlan, TTLS } from '../_plans.js';
import { ensureSchema } from '../_schema.js';
import { CIPHERTEXT_RE, newDeleteToken, newShareId, NO_STORE, sweepExpired } from '../_shares.js';

/**
 * POST /api/shares — create an encrypted, expiring share link.
 * Body: { ciphertext, ttl: '10m'|'1h'|'1d'|'7d'|'30d', maxViews?: number|null }
 * The ciphertext was encrypted in the browser; the key never reaches us.
 * Works signed out (free limits, per-IP rate limit). Plan limits are
 * enforced HERE, not trusted from the client.
 * Returns { id, deleteToken, expiresAt, maxViews }.
 *
 * GET /api/shares — signed-in user's own live links (metadata only).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  await ensureSchema(env);
  const user = await requireUser(context);
  const plan = await getPlan(env, user?.id);

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('Invalid JSON body.');
  }
  const ciphertext = typeof body?.ciphertext === 'string' ? body.ciphertext : '';
  if (!CIPHERTEXT_RE.test(ciphertext)) return bad('ciphertext must be base64url AES-GCM output.');
  if (ciphertext.length > plan.maxBytes) {
    return json(
      { error: `Too large for the ${plan.id} plan (max ${Math.round(plan.maxBytes / 1024)} KB).`, code: 'too_large', plan: plan.id },
      413
    );
  }
  const ttl = body?.ttl;
  if (!Object.hasOwn(TTLS, ttl)) return bad('ttl must be one of ' + Object.keys(TTLS).join(', ') + '.');
  if (!plan.ttls.includes(ttl)) {
    return json({ error: `Links that last ${ttl} are a Pro feature.`, code: 'pro_required', plan: plan.id }, 402);
  }
  let maxViews = body?.maxViews ?? null;
  if (maxViews !== null) {
    if (!Number.isInteger(maxViews) || maxViews < 1) return bad('maxViews must be a positive whole number or null.');
    if (maxViews > 1 && !plan.viewLimits) {
      return json({ error: 'View limits above 1 are a Pro feature.', code: 'pro_required', plan: plan.id }, 402);
    }
    if (maxViews > plan.maxViews) return bad(`maxViews can be at most ${plan.maxViews}.`);
  }

  const who = user ? 'user:' + user.id : 'ip:' + clientIp(request);
  if (!(await rateLimit(env, 'share-create:' + who, user ? 60 : 20, 60 * 60 * 1000))) {
    return json({ error: 'Too many share links — try again in a while.', code: 'rate_limited' }, 429);
  }

  const now = Date.now();
  await sweepExpired(env, now);
  const id = newShareId();
  const deleteToken = newDeleteToken();
  const expiresAt = now + TTLS[ttl];
  await env.DB.prepare(
    'INSERT INTO shares (id, owner_id, delete_hash, ciphertext, size_bytes, expires_at, max_views, views, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
  )
    .bind(id, user?.id ?? null, await sha256hex('share-del:' + deleteToken), ciphertext, ciphertext.length, expiresAt, maxViews, now)
    .run();
  return json({ id, deleteToken, expiresAt, maxViews }, 201, NO_STORE);
}

export async function onRequestGet(context) {
  const { env } = context;
  const user = await requireUser(context);
  if (!user) return bad('Not signed in.', 401);
  await ensureSchema(env);
  const { results } = await env.DB.prepare(
    'SELECT id, size_bytes AS sizeBytes, expires_at AS expiresAt, max_views AS maxViews, views, created_at AS createdAt FROM shares WHERE owner_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 100'
  )
    .bind(user.id, Date.now())
    .all();
  return json({ shares: results }, 200, NO_STORE);
}
