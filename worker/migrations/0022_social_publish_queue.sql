CREATE TABLE IF NOT EXISTS mina_social_publish_queue (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x', 'facebook', 'reddit', 'discord')),
  account_id TEXT NOT NULL,
  review_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  content_json TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'published', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 3),
  lease_token TEXT,
  lease_until INTEGER,
  provider_post_id TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (review_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_mina_social_publish_queue_due
  ON mina_social_publish_queue(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_mina_social_publish_queue_owner
  ON mina_social_publish_queue(owner_id, created_at);
