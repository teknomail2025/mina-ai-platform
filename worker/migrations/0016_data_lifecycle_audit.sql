CREATE TABLE IF NOT EXISTS mina_data_lifecycle_audit (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('export_requested','export_completed','delete_requested','delete_completed','retention_purge','schema_rollback')),
  status TEXT NOT NULL CHECK (status IN ('pending','completed','failed','cancelled')),
  scope_json TEXT NOT NULL,
  approval_id TEXT,
  verification_json TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE(owner_id,id)
);
CREATE INDEX IF NOT EXISTS idx_mina_data_lifecycle_audit_owner_time ON mina_data_lifecycle_audit(owner_id,created_at);
CREATE INDEX IF NOT EXISTS idx_mina_data_lifecycle_audit_status ON mina_data_lifecycle_audit(status,created_at);
