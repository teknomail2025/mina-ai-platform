-- Social publishing: metadata only. OAuth tokens/secrets must never be stored in these tables.
CREATE TABLE IF NOT EXISTS mina_social_accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x', 'instagram', 'facebook', 'reddit')),
  provider_account_id TEXT NOT NULL,
  display_name TEXT,
  connected INTEGER NOT NULL DEFAULT 0 CHECK (connected IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(platform, provider_account_id)
);

CREATE TABLE IF NOT EXISTS mina_social_posts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x', 'instagram', 'facebook', 'reddit')),
  account_id TEXT NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'rejected', 'queued', 'publishing', 'published', 'failed')),
  moderation_json TEXT,
  provider_post_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(account_id) REFERENCES mina_social_accounts(id)
);

CREATE INDEX IF NOT EXISTS idx_mina_social_posts_status_created
  ON mina_social_posts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_mina_social_posts_account_created
  ON mina_social_posts(account_id, created_at);
