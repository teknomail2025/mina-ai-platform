-- Server-side administrator session registry. Deleting a jti revokes its token immediately.
CREATE TABLE IF NOT EXISTS mina_admin_sessions (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_admin_sessions_expiry
  ON mina_admin_sessions(expires_at);
