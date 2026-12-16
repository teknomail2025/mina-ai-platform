-- Promote runtime-created D1 tables into the versioned migration chain.
-- This makes clean database provisioning deterministic. Existing runtime
-- CREATE TABLE IF NOT EXISTS guards remain harmless and backward compatible.

CREATE TABLE IF NOT EXISTS mina_usage_refunds (
  reservation_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('pending', 'completed')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mina_self_healing_incidents (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  route TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_self_healing_incidents_created
  ON mina_self_healing_incidents(created_at DESC);

CREATE TABLE IF NOT EXISTS mina_self_healing_proposals (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  files_json TEXT NOT NULL,
  test_plan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review',
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  FOREIGN KEY (incident_id) REFERENCES mina_self_healing_incidents(id)
);
CREATE INDEX IF NOT EXISTS idx_mina_self_healing_proposals_created
  ON mina_self_healing_proposals(created_at DESC);

CREATE TABLE IF NOT EXISTS mina_self_healing_patches (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL UNIQUE,
  patch_text TEXT NOT NULL,
  explanation TEXT NOT NULL,
  files_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (proposal_id) REFERENCES mina_self_healing_proposals(id)
);

CREATE TABLE IF NOT EXISTS mina_self_healing_diagnosis_claims (
  incident_id TEXT PRIMARY KEY,
  claim_token TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed')),
  lease_until INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES mina_self_healing_incidents(id)
);
CREATE INDEX IF NOT EXISTS idx_mina_self_healing_diagnosis_claims_lease
  ON mina_self_healing_diagnosis_claims(status, lease_until);
