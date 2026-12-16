CREATE TABLE IF NOT EXISTS mina_scheduled_task_leases (
  task_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_scheduled_task_leases_expiry
  ON mina_scheduled_task_leases(lease_until);
