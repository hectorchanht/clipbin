import { bad, json, requireUser } from '../../_lib.js';
import { STAMP, schedulePurge } from '../../_softdelete.js';

/**
 * DELETE /api/images/:id — soft-deletes the image (deleted_at stamped).
 * The R2 object stays for the 30-day recovery window; the purge removes
 * both after that.
 */
export async function onRequestDelete(context) {
  const { env, params } = context;
  const user = await requireUser(context);
  if (!user) return bad('Not logged in.', 401);
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return bad('Invalid id.');

  const r = await env.DB.prepare(`UPDATE images SET ${STAMP} WHERE id = ? AND user_id = ? AND deleted_at IS NULL`)
    .bind(id, user.id)
    .run();
  if (r.meta.changes === 0) return bad('Image not found.', 404);
  await schedulePurge(context);
  return json({ ok: true });
}
