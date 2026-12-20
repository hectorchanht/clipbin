/**
 * Soft delete (not routed: leading underscore). Dawn-App-Playbook §A
 * "Soft delete by default": a user's delete stamps deleted_at; the row
 * (and an image's R2 object) stays recoverable for RETENTION_DAYS, then
 * purgeDeleted() removes it for real. The purge rides on delete requests
 * (context.waitUntil, bounded per call), so it needs no cron and no
 * human step, and a deleted image stops costing storage after the window.
 */
export const RETENTION_DAYS = 30;
const PURGE_LIMIT = 200;
const NOW_ISO = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const STAMP = `deleted_at = ${NOW_ISO}`;

/** ISO cutoff: rows soft-deleted before this are past the recovery window. */
export function purgeCutoff(now = Date.now()) {
  return new Date(now - RETENTION_DAYS * 86400_000).toISOString();
}

/** Hard-delete rows soft-deleted more than RETENTION_DAYS ago (bounded). */
export async function purgeDeleted(env, now = Date.now()) {
  const cutoff = purgeCutoff(now);
  const imgs = await env.DB.prepare(
    'SELECT id, r2_key FROM images WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT ?'
  )
    .bind(cutoff, PURGE_LIMIT)
    .all();
  for (const r of imgs.results || []) {
    if (env.IMAGES) await env.IMAGES.delete(r.r2_key);
    // hard-delete: retention purge after the 30-day recovery window
    await env.DB.prepare('DELETE FROM images WHERE id = ?').bind(r.id).run();
  }
  await env.DB.batch([
    // hard-delete: retention purge after the 30-day recovery window
    env.DB.prepare(
      'DELETE FROM clips WHERE id IN (SELECT id FROM clips WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT ?)'
    ).bind(cutoff, PURGE_LIMIT),
    // hard-delete: retention purge after the 30-day recovery window
    env.DB.prepare('DELETE FROM settings WHERE deleted_at IS NOT NULL AND deleted_at < ?').bind(cutoff),
  ]);
}

/** Run the purge after the response (Pages waitUntil), or inline in tests. */
export function schedulePurge(context) {
  const p = purgeDeleted(context.env).catch((e) => console.error('softdelete purge failed', e));
  if (typeof context.waitUntil === 'function') context.waitUntil(p);
  return p;
}
