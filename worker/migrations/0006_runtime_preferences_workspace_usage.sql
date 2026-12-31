-- Declare the D1 tables used by the single-admin Worker.
-- Definitions intentionally match the existing lazy CREATE TABLE guards so
-- this migration is safe when those tables were already created at runtime.

CREATE TABLE IF NOT EXISTS mina_admin_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_admin_workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_daily_usage (
  user_id TEXT NOT NULL,
  usage_type TEXT NOT NULL,
  usage_day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, usage_type, usage_day)
);
