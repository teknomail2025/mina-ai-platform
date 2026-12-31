-- Independent, role-scoped task approval evidence and replay-resistant approver TOTP state.
CREATE TABLE IF NOT EXISTS mina_task_approver_mfa_state (
  approver_id TEXT PRIMARY KEY,
  last_accepted_step INTEGER NOT NULL DEFAULT -1 CHECK (last_accepted_step >= -1),
  last_approval_id TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_agent_task_approvals (
  approval_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  task_version INTEGER NOT NULL CHECK (task_version >= 1),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64 AND request_fingerprint NOT GLOB '*[^a-f0-9]*'),
  action_scope TEXT NOT NULL CHECK (action_scope IN ('execute')),
  status TEXT NOT NULL CHECK (status IN ('consumed')),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (requester_id <> approver_id),
  CHECK (expires_at > consumed_at),
  UNIQUE (task_id, task_version),
  FOREIGN KEY (task_id) REFERENCES mina_agent_work_items(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_mina_agent_task_approvals_owner_created
  ON mina_agent_task_approvals(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mina_agent_task_approvals_approver_created
  ON mina_agent_task_approvals(approver_id, created_at DESC);
