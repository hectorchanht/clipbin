import { bad, json, requireUser } from '../_lib.js';
import { STAMP, schedulePurge } from '../_softdelete.js';

/** GET /api/clips?page=&pageSize= — one page of the user's clips, newest first. */
export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await requireUser(context);
  if (!user) return bad('Not logged in.', 401);

  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const start = (page - 1) * pageSize;

  const rows = await env.DB.prepare(
    'SELECT id, val, created_at FROM clips WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?'
  )
    .bind(user.id, pageSize + 1, start)
    .all();
  const all = rows.results || [];
  return json({ items: all.slice(0, pageSize), hasMore: all.length > pageSize });
}

/** POST /api/clips  { val } — save a clip. */
export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await requireUser(context);
  if (!user) return bad('Not logged in.', 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('Invalid JSON.');
  }
  const val = String(body.val ?? '').trim();
  if (!val) return bad('Nothing to save — the text is empty.');
  if (val.length > 100000) return bad('Text is too long (100k characters max).');

  const r = await env.DB.prepare('INSERT INTO clips (user_id, val) VALUES (?, ?)').bind(user.id, val).run();
  return json({ ok: true, id: Number(r.meta.last_row_id) });
}

/**
 * DELETE /api/clips — full reset: soft-deletes ALL of the user's clips,
 * images and settings (deleted_at stamped, recoverable for 30 days; the
 * image R2 objects go with the rows when the purge runs).
 */
export async function onRequestDelete(context) {
  const { env } = context;
  const user = await requireUser(context);
  if (!user) return bad('Not logged in.', 401);

  await env.DB.batch([
    env.DB.prepare(`UPDATE images SET ${STAMP} WHERE user_id = ? AND deleted_at IS NULL`).bind(user.id),
    env.DB.prepare(`UPDATE clips SET ${STAMP} WHERE user_id = ? AND deleted_at IS NULL`).bind(user.id),
    env.DB.prepare(`UPDATE settings SET ${STAMP} WHERE user_id = ? AND deleted_at IS NULL`).bind(user.id),
  ]);
  await schedulePurge(context);
  return json({ ok: true });
}
