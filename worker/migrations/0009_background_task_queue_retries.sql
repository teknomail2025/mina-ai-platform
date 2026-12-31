-- Opt-in scheduled execution and bounded retry metadata for durable tasks.
ALTER TABLE mina_tasks ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'manual' CHECK (execution_mode IN ('manual','background'));
ALTER TABLE mina_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mina_tasks ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE mina_tasks ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mina_tasks ADD COLUMN last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_mina_tasks_background_due
  ON mina_tasks(execution_mode, status, next_attempt_at, created_at);
