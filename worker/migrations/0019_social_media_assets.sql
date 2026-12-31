CREATE TABLE IF NOT EXISTS mina_social_media_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type = 'image/jpeg'),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 8388608),
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'deleted')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_social_media_assets_owner
  ON mina_social_media_assets(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_mina_social_media_assets_expiry
  ON mina_social_media_assets(status, expires_at);
