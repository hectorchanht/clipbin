-- Sign-in code (2026-11-28): magic-link-only sign-in cannot reach an
-- installed web app. A standalone PWA (Add to Home Screen, esp. iOS) has
-- an isolated cookie/storage jar, so the session set when the email link
-- is redeemed in the default browser NEVER reaches the home-screen app.
-- The fix follows the Dawn APP AUTH STANDARD (2026-10-20): a 6-digit code
-- minted on the SAME magic_tokens row as the link — one login intent,
-- two credentials, either one burns the row. code_hash is
-- sha256('code:' + code), the @dawn-studio/auth binding format (the raw
-- code only ever exists in the email), and code_attempts counts wrong
-- tries (5 burns the row, killing the link with it). Both columns are
-- nullable/backward-compatible: rows minted before this migration
-- simply have no code.
ALTER TABLE magic_tokens ADD COLUMN code_hash TEXT;
ALTER TABLE magic_tokens ADD COLUMN code_attempts INTEGER NOT NULL DEFAULT 0;
