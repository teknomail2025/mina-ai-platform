-- Short-lived OAuth handshakes only. Provider access/refresh tokens never belong here.
CREATE TABLE IF NOT EXISTS mina_social_oauth_transactions (
  state_hash TEXT PRIMARY KEY,
  session_jti TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('x', 'instagram', 'facebook', 'reddit')),
  encrypted_payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  CHECK (expires_at > created_at),
  CHECK (expires_at - created_at <= 900000)
);
CREATE INDEX IF NOT EXISTS idx_mina_social_oauth_transactions_expiry
  ON mina_social_oauth_transactions(expires_at);
CREATE INDEX IF NOT EXISTS idx_mina_social_oauth_transactions_session
  ON mina_social_oauth_transactions(session_jti, expires_at);
