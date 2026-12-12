-- One-time OAuth state and encrypted GitHub App user-token storage.
CREATE TABLE IF NOT EXISTS mina_github_oauth_states (
  state_hash TEXT PRIMARY KEY,
  verifier_ciphertext TEXT NOT NULL,
  verifier_iv TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_github_oauth_states_expiry
  ON mina_github_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS mina_github_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token_ciphertext TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  account_login TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  access_token_expires_at INTEGER NOT NULL,
  refresh_token_expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
