-- Track admin login attempts using one-way IP digests only.
CREATE TABLE IF NOT EXISTS mina_admin_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_admin_login_attempts_updated
  ON mina_admin_login_attempts(updated_at);
