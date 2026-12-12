-- Protect the single-admin entry point and support server-side session revocation.
-- IP addresses are stored only as one-way SHA-256 digests.
CREATE TABLE IF NOT EXISTS mina_admin_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_admin_login_attempts_updated
  ON mina_admin_login_attempts(updated_at);

CREATE TABLE IF NOT EXISTS mina_admin_sessions (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_admin_sessions_expiry
  ON mina_admin_sessions(expires_at);
