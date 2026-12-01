-- Encrypted, expiring share links + Clipbin Pro (2026-12-01).
--
-- shares: the server stores ONLY ciphertext. The AES-GCM key is made in
-- the sender's browser and travels in the link's #fragment, which
-- browsers never send to a server — so neither Clipbin nor Cloudflare
-- can read a shared clip. A row dies at expires_at, or the moment its
-- last allowed view is taken (burn after reading).
--
-- subscriptions: Clipbin's own record of who is Pro. D1 is the source of
-- truth for the plan; Stripe is only the payment rail and writes here
-- through the signed webhook. stripe_events makes that webhook
-- idempotent (Stripe retries deliveries).
--
-- Additive only (new tables, no change to existing ones). The same
-- statements live in functions/_schema.js, which runs them idempotently
-- at runtime, so a deploy never depends on someone pasting this file into
-- the D1 console; tests/shares.test.mjs fails if the two drift apart.
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  owner_id TEXT,
  delete_hash TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_views INTEGER,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_expires ON shares(expires_at);
CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_id, created_at);
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  current_period_end INTEGER,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions(stripe_customer_id);
CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);
