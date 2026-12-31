-- Durable, resumable task state for bounded multi-step work.
CREATE TABLE IF NOT EXISTS mina_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','paused','completed','failed')),
  current_step INTEGER NOT NULL DEFAULT 0,
  max_steps INTEGER NOT NULL,
  checkpoint_json TEXT NOT NULL DEFAULT '{}',
  summary TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mina_tasks_owner_updated
  ON mina_tasks(owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mina_tasks_expiry
  ON mina_tasks(expires_at);
