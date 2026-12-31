-- Encrypted provider credentials only. Never add plaintext access/refresh token columns.
CREATE TABLE IF NOT EXISTS mina_social_token_vault (
  connection_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('x', 'instagram', 'facebook', 'reddit')),
  provider_account_hash TEXT NOT NULL,
  encrypted_payload_json TEXT NOT NULL,
  access_expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider, provider_account_hash)
);
CREATE INDEX IF NOT EXISTS idx_mina_social_token_vault_owner_status
  ON mina_social_token_vault(owner_id, status, updated_at DESC);
