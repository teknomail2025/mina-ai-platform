CREATE TABLE IF NOT EXISTS mina_admin_action_audit (
  event_id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success','denied','failed','requested')),
  actor_id TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  request_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  signature TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_action_audit_created_at
  ON mina_admin_action_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_action_audit_actor_created
  ON mina_admin_action_audit(actor_id, created_at DESC);
CREATE TRIGGER IF NOT EXISTS trg_admin_action_audit_no_update
BEFORE UPDATE ON mina_admin_action_audit
BEGIN SELECT RAISE(ABORT, 'admin action audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_admin_action_audit_no_delete
BEFORE DELETE ON mina_admin_action_audit
BEGIN SELECT RAISE(ABORT, 'admin action audit is append-only'); END;
