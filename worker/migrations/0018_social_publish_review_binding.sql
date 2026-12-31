-- A single approved review may authorize at most one Instagram publishing attempt.
ALTER TABLE mina_social_posts ADD COLUMN review_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mina_social_posts_review_id
  ON mina_social_posts(review_id) WHERE review_id IS NOT NULL;
