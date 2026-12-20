-- Soft delete by default (2026-12-20, Dawn-App-Playbook §A, conv-575).
--
-- clips, images, settings and users are user records: a delete stamps
-- deleted_at instead of removing the row, and every read filters
-- deleted_at IS NULL. A soft-deleted row is recoverable for 30 days;
-- after that functions/_softdelete.js purges it (and an image's R2
-- object) on its own, so storage never grows without bound.
--
-- shares and subscriptions keep hard semantics on purpose; the reasons
-- are recorded in dawn-data.json.
--
-- SQLite has no ADD COLUMN IF NOT EXISTS, so this file is not
-- idempotent on its own. The same columns are added at runtime by
-- functions/_schema.js ensureSoftDelete() (checks PRAGMA table_info
-- first), so a deploy never waits on a console paste;
-- tests/softdelete.test.mjs fails if the two drift apart.
ALTER TABLE clips ADD COLUMN deleted_at TEXT;
ALTER TABLE images ADD COLUMN deleted_at TEXT;
ALTER TABLE settings ADD COLUMN deleted_at TEXT;
ALTER TABLE users ADD COLUMN deleted_at TEXT;
