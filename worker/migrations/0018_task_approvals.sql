-- Server-side, short-lived, single-use task approvals bound to one exact task version.
ALTER TABLE mina_agent_work_items ADD COLUMN approval_id TEXT;

CREATE TABLE IF NOT EXISTS mina_agent_task_approvals (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint) = 64),
  action_scope TEXT NOT NULL CHECK(action_scope = 'execute'),
  task_version INTEGER NOT NULL CHECK(task_version > 0),
  approved_version INTEGER NOT NULL CHECK(approved_version = task_version + 1),
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('consumed','revoked')),
  consumed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK(requester_id = owner_id),
  CHECK(approver_id <> requester_id),
  FOREIGN KEY(task_id) REFERENCES mina_agent_work_items(id) ON DELETE RESTRICT,
  UNIQUE(task_id, owner_id, task_version, action_scope)
);

CREATE INDEX IF NOT EXISTS idx_mina_agent_task_approvals_expiry
  ON mina_agent_task_approvals(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_mina_agent_task_approvals_task
  ON mina_agent_task_approvals(owner_id, task_id, approved_version);

-- TOTP replay protection is tracked independently for the second identity.
CREATE TABLE IF NOT EXISTS mina_task_approver_mfa_state (
  approver_id TEXT PRIMARY KEY,
  last_accepted_step INTEGER NOT NULL DEFAULT -1,
  updated_at INTEGER NOT NULL
);
