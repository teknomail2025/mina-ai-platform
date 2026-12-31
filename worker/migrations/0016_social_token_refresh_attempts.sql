-- Cooldown ledger prevents minute-level scheduled retries from hammering Meta.
CREATE TABLE IF NOT EXISTS mina_social_token_refresh_attempts (
  connection_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  attempted_at INTEGER NOT NULL,
  result_code TEXT NOT NULL CHECK (result_code IN ('pending', 'refreshed', 'deferred', 'failed'))
);
CREATE INDEX IF NOT EXISTS idx_mina_social_token_refresh_attempts_owner_time
  ON mina_social_token_refresh_attempts(owner_id, attempted_at);
