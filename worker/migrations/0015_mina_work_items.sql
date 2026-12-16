CREATE TABLE IF NOT EXISTS mina_agent_work_items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low','normal','high','critical')),
  status TEXT NOT NULL CHECK (status IN ('proposed','planned','in_progress','blocked','completed','cancelled')),
  due_at INTEGER,
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  requires_approval INTEGER NOT NULL DEFAULT 1 CHECK (requires_approval IN (0,1)),
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  checkpoint_json TEXT,
  lease_token TEXT,
  lease_until INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  max_retries INTEGER NOT NULL DEFAULT 3,
  approved_at INTEGER,
  approved_by TEXT,
  last_error TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_mina_agent_work_items_ready ON mina_agent_work_items(owner_id,status,next_attempt_at,priority,due_at);
CREATE INDEX IF NOT EXISTS idx_mina_agent_work_items_expired_lease ON mina_agent_work_items(status,lease_until);
CREATE TABLE IF NOT EXISTS mina_agent_work_item_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  event TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(task_id) REFERENCES mina_agent_work_items(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_mina_agent_work_item_events_task_time ON mina_agent_work_item_events(owner_id,task_id,created_at);
