-- Bind connected social account metadata to its owner and encrypted token-vault record.
ALTER TABLE mina_social_accounts ADD COLUMN owner_id TEXT NOT NULL DEFAULT '';
ALTER TABLE mina_social_accounts ADD COLUMN token_connection_id TEXT;
CREATE INDEX IF NOT EXISTS idx_mina_social_accounts_owner_platform
  ON mina_social_accounts(owner_id, platform, connected);
