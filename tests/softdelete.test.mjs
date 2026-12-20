// Soft-delete seam suite (2026-12-20, Dawn-App-Playbook §A "Soft delete
// by default", conv-575). Each test fails if one promise breaks:
//   - the runtime schema adds exactly the columns migration 0004 adds,
//     and a production DB that never got 0004 keeps working;
//   - a soft-deleted row is invisible to every read and write path;
//   - no handler hard-deletes a user record outside the retention purge;
//   - every table that keeps hard deletes says why in dawn-data.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { harness } from './helpers/http.mjs';
import { createTestDb } from './helpers/d1.mjs';
import { SOFT_DELETE_TABLES, ensureSoftDelete } from '../functions/_schema.js';
import { RETENTION_DAYS, purgeDeleted } from '../functions/_softdelete.js';
import { onRequestGet as listClips, onRequestPost as postClip, onRequestDelete as resetAll } from '../functions/api/clips.js';
import { onRequestPatch as patchClip, onRequestDelete as deleteClip } from '../functions/api/clips/[id].js';
import { onRequestGet as getSettings, onRequestPut as putSettings } from '../functions/api/settings.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cols = (db, t) => db._raw.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);

test('runtime soft-delete tables == migration 0004, and ensureSoftDelete upgrades a DB without it (idempotent)', async () => {
  const sql = readFileSync(path.join(ROOT, 'd1/migrations/0004_soft_delete.sql'), 'utf8');
  const migrated = [...sql.matchAll(/^ALTER TABLE (\w+) ADD COLUMN deleted_at TEXT;$/gm)].map((m) => m[1]);
  assert.deepEqual([...migrated].sort(), [...SOFT_DELETE_TABLES].sort(), 'functions/_schema.js drifted from 0004_soft_delete.sql');

  const db = createTestDb({ skip: ['0004_soft_delete.sql'] });
  for (const t of SOFT_DELETE_TABLES) assert.ok(!cols(db, t).includes('deleted_at'), `${t} starts without deleted_at`);
  await ensureSoftDelete({ DB: db });
  for (const t of SOFT_DELETE_TABLES) assert.ok(cols(db, t).includes('deleted_at'), `${t} gains deleted_at`);
  // A second isolate (fresh memo key, same database) must skip, not fail.
  await ensureSoftDelete({ DB: { ...db, prepare: db.prepare.bind(db) } });
  // And a fully migrated DB is a no-op.
  await ensureSoftDelete({ DB: createTestDb() });
});

test('a production DB that never got 0004 still serves signed-in requests (requireUser runs the upgrade first)', async () => {
  const h = harness();
  const old = createTestDb({ skip: ['0004_soft_delete.sql'] });
  h.env.DB = old;
  // Re-create the signed-in user on the old DB (harness signIn writes h.db).
  const u = await h.signIn();
  for (const r of h.db._raw.prepare('SELECT * FROM users').all()) old._raw.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(r.id, r.email);
  for (const r of h.db._raw.prepare('SELECT * FROM sessions').all()) old._raw.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(r.token_hash, r.user_id, r.expires_at);
  assert.equal((await h.call(postClip, { method: 'POST', body: { val: 'hi' }, cookie: u.cookie })).status, 200);
  const l = await h.call(listClips, { cookie: u.cookie });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.deepEqual(l.data.items.map((c) => c.val), ['hi']);
});

test('a soft-deleted user is signed out everywhere (401), the row kept', async () => {
  const h = harness();
  const u = await h.signIn();
  assert.equal((await h.call(listClips, { cookie: u.cookie })).status, 200);
  h.db._raw.prepare("UPDATE users SET deleted_at = '2026-12-20T00:00:00.000Z' WHERE id = ?").run(u.id);
  assert.equal((await h.call(listClips, { cookie: u.cookie })).status, 401);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM users WHERE id = ?').get(u.id).n, 1);
});

test('a soft-deleted clip cannot be edited or re-deleted, and stays recoverable until the purge', async () => {
  const h = harness();
  const u = await h.signIn();
  const { data: { id } } = await h.call(postClip, { method: 'POST', body: { val: 'keep me' }, cookie: u.cookie });
  assert.equal((await h.call(deleteClip, { method: 'DELETE', params: { id: String(id) }, cookie: u.cookie })).status, 200);
  assert.equal((await h.call(patchClip, { method: 'PATCH', params: { id: String(id) }, body: { val: 'x' }, cookie: u.cookie })).status, 404);
  const row = h.db._raw.prepare('SELECT val, deleted_at FROM clips WHERE id = ?').get(id);
  assert.equal(row.val, 'keep me', 'content untouched');
  assert.match(row.deleted_at, /^\d{4}-\d\d-\d\dT/, 'deleted_at is an ISO stamp');

  // Recoverable = clearing deleted_at brings it back.
  h.db._raw.prepare('UPDATE clips SET deleted_at = NULL WHERE id = ?').run(id);
  assert.deepEqual((await h.call(listClips, { cookie: u.cookie })).data.items.map((c) => c.val), ['keep me']);

  h.db._raw.prepare('UPDATE clips SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  await purgeDeleted(h.env, Date.now() + (RETENTION_DAYS - 1) * 86400_000);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM clips').get().n, 1, 'kept inside the window');
  await purgeDeleted(h.env, Date.now() + (RETENTION_DAYS + 1) * 86400_000);
  assert.equal(h.db._raw.prepare('SELECT COUNT(*) n FROM clips').get().n, 0, 'purged after the window');
});

test('settings saved after a reset come back to life (upsert clears deleted_at)', async () => {
  const h = harness({ IMAGES: { async delete() {} } });
  const u = await h.signIn();
  await h.call(putSettings, { method: 'PUT', body: { pageSize: 20 }, cookie: u.cookie });
  await h.call(resetAll, { method: 'DELETE', cookie: u.cookie });
  assert.deepEqual((await h.call(getSettings, { cookie: u.cookie })).data, { settings: {} });
  await h.call(putSettings, { method: 'PUT', body: { pageSize: 5 }, cookie: u.cookie });
  assert.deepEqual((await h.call(getSettings, { cookie: u.cookie })).data, { settings: { pageSize: 5 } });
});

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
}

test('no handler hard-deletes clips/images/settings/users outside the retention purge', () => {
  const offenders = [];
  for (const f of walk(path.join(ROOT, 'functions'))) {
    if (f.endsWith('_softdelete.js')) continue;
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/DELETE\s+FROM\s+(clips|images|settings|users)\b/gi)) offenders.push(`${path.relative(ROOT, f)}: ${m[0]}`);
  }
  assert.deepEqual(offenders, [], 'soft-delete (UPDATE ... SET deleted_at) instead');
});

test('every hard-delete table carries its reason in dawn-data.json', () => {
  const data = JSON.parse(readFileSync(path.join(ROOT, 'dawn-data.json'), 'utf8'));
  for (const t of ['shares', 'subscriptions']) {
    assert.ok(String(data.hardDelete?.[t] || '').split(/\s+/).length >= 3, `${t} needs a hard-delete reason`);
  }
});
