-- GitHub App OAuth state and encrypted user-token storage.
-- The current application has one administrator identity; account_id scoping is a future multi-user migration.
CREATE TABLE IF NOT EXISTS mina_github_oauth_states (
  state_hash TEXT PRIMARY KEY,
  verifier_enc TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (length(state_hash) = 43)
);

CREATE INDEX IF NOT EXISTS idx_mina_github_oauth_states_expiry
  ON mina_github_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS mina_github_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT,
  token_expires_at INTEGER,
  refresh_expires_at INTEGER,
  github_user TEXT NOT NULL,
  github_user_id INTEGER NOT NULL,
  scopes TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  refresh_lock_token TEXT,
  refresh_lock_until INTEGER,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_mina_github_connection_refresh_lease
  ON mina_github_connection(refresh_lock_until);
