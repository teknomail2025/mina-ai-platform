CREATE TABLE IF NOT EXISTS mina_discord_interactions (
  interaction_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('deferred', 'completed', 'failed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_discord_interactions_created
  ON mina_discord_interactions(created_at);
CREATE INDEX IF NOT EXISTS idx_mina_discord_interactions_status
  ON mina_discord_interactions(status, updated_at);
