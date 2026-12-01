/**
 * Runtime schema for the share-link + Pro tables (mirror of
 * d1/migrations/0003_shares_billing.sql — a test fails if they drift).
 *
 * Every statement is CREATE ... IF NOT EXISTS, so running it again is a
 * no-op. Handlers that touch these tables call ensureSchema(env) first;
 * it runs once per isolate per database. This removes the old manual
 * step ("paste the migration into the D1 console"), which is exactly the
 * kind of step that silently stalls a deploy.
 */
export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  owner_id TEXT,
  delete_hash TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_views INTEGER,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
)`,
  'CREATE INDEX IF NOT EXISTS idx_shares_expires ON shares(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_id, created_at)',
  `CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  current_period_end INTEGER,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  updated_at INTEGER NOT NULL
)`,
  'CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions(stripe_customer_id)',
  `CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
)`,
];

const done = new WeakMap();

export function ensureSchema(env) {
  const db = env.DB;
  if (!done.has(db)) {
    const p = (async () => {
      for (const sql of SCHEMA_STATEMENTS) await db.prepare(sql).run();
    })();
    // A failed attempt must be retried on the next request, not cached.
    p.catch(() => done.delete(db));
    done.set(db, p);
  }
  return done.get(db);
}
