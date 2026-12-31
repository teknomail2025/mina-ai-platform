CREATE TABLE IF NOT EXISTS mina_social_content_reviews (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x', 'instagram', 'facebook', 'reddit')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'rejected', 'blocked', 'queued', 'published')),
  content_hash TEXT NOT NULL,
  policy_version TEXT,
  review_json TEXT,
  reason_code TEXT,
  scheduled_at INTEGER,
  provider_post_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_social_reviews_status_created ON mina_social_content_reviews(status, created_at);
CREATE INDEX IF NOT EXISTS idx_mina_social_reviews_schedule ON mina_social_content_reviews(status, scheduled_at);
