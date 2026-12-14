-- Complete the single-admin runtime schema before application traffic.
-- These tables were previously created lazily by Worker requests. Keeping them
-- in D1 migrations makes schema state explicit and reproducible across envs.

CREATE TABLE IF NOT EXISTS mina_admin_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_admin_workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_daily_usage (
  user_id TEXT NOT NULL,
  usage_type TEXT NOT NULL CHECK (usage_type IN ('chat', 'image_generation', 'image_analysis', 'live_minutes', 'file_bytes')),
  usage_day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, usage_type, usage_day)
);
