import { bad, clientIp, json, rateLimit, requireUser, sha256hex, timingSafeEqual } from '../../_lib.js';
import { ensureSchema } from '../../_schema.js';
import { NO_STORE, SHARE_ID_RE } from '../../_shares.js';

/**
 * /api/shares/:id
 *   GET    → metadata only { expiresAt, maxViews, views } — never the
 *            ciphertext, never counts as a view. Link-preview bots and
 *            prefetchers can't burn a burn-after-reading link.
 *   POST   → open: counts one view and returns { ciphertext, ... }.
 *            Atomic: the view is taken in the same UPDATE that checks the
 *            limit, so two racing opens of a 1-view link can't both win.
 *            The row is deleted the moment its last view is taken.
 *   DELETE → revoke, by the owner's session or the X-Delete-Token the
 *            creator got back (signed-out creators have no session).
 * Missing, expired and used-up links all answer the same 404.
 */
const gone = () => json({ error: 'This link has expired, was used up, or never existed.', code: 'gone' }, 404, NO_STORE);

export async function onRequestGet({ env, params }) {
  if (!SHARE_ID_RE.test(params.id)) return gone();
  await ensureSchema(env);
  const row = await env.DB.prepare(
    'SELECT expires_at AS expiresAt, max_views AS maxViews, views FROM shares WHERE id = ? AND expires_at > ? AND (max_views IS NULL OR views < max_views)'
  )
    .bind(params.id, Date.now())
    .first();
  return row ? json(row, 200, NO_STORE) : gone();
}

export async function onRequestPost({ request, env, params }) {
  if (!SHARE_ID_RE.test(params.id)) return gone();
  await ensureSchema(env);
  if (!(await rateLimit(env, 'share-open:' + clientIp(request), 120, 60 * 1000))) {
    return json({ error: 'Too many requests — slow down.', code: 'rate_limited' }, 429);
  }
  const now = Date.now();
  const row = await env.DB.prepare(
    'UPDATE shares SET views = views + 1 WHERE id = ? AND expires_at > ? AND (max_views IS NULL OR views < max_views) RETURNING ciphertext, expires_at AS expiresAt, max_views AS maxViews, views'
  )
    .bind(params.id, now)
    .first();
  if (!row) {
    // Expired or used up: make sure the ciphertext is gone, not just hidden.
    // hard-delete: burn-after-reading ciphertext must be gone, not hidden
    await env.DB.prepare('DELETE FROM shares WHERE id = ? AND (expires_at <= ? OR (max_views IS NOT NULL AND views >= max_views))')
      .bind(params.id, now)
      .run();
    return gone();
  }
  if (row.maxViews !== null && row.views >= row.maxViews) {
    // hard-delete: last allowed view taken, burn the ciphertext now
    await env.DB.prepare('DELETE FROM shares WHERE id = ?').bind(params.id).run();
  }
  return json(
    {
      ciphertext: row.ciphertext,
      expiresAt: row.expiresAt,
      maxViews: row.maxViews,
      viewsLeft: row.maxViews === null ? null : row.maxViews - row.views,
    },
    200,
    NO_STORE
  );
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  if (!SHARE_ID_RE.test(params.id)) return gone();
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT owner_id, delete_hash FROM shares WHERE id = ?').bind(params.id).first();
  if (!row) return gone();
  const user = await requireUser(context);
  const token = request.headers.get('X-Delete-Token') || '';
  const byOwner = user && row.owner_id && user.id === row.owner_id;
  const byToken = token && timingSafeEqual(await sha256hex('share-del:' + token), row.delete_hash);
  if (!byOwner && !byToken) return bad('Not allowed to delete this link.', 403);
  // hard-delete: a revoked share link must stop existing, ciphertext included
  await env.DB.prepare('DELETE FROM shares WHERE id = ?').bind(params.id).run();
  return json({ ok: true }, 200, NO_STORE);
}
