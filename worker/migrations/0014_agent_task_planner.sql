CREATE TABLE IF NOT EXISTS mina_agent_tasks (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
 priority TEXT NOT NULL CHECK(priority IN ('low','normal','high','critical')),
 status TEXT NOT NULL CHECK(status IN ('proposed','planned','in_progress','blocked','completed','cancelled')),
 due_at INTEGER, dependencies_json TEXT NOT NULL DEFAULT '[]', tags_json TEXT NOT NULL DEFAULT '[]',
 requires_approval INTEGER NOT NULL DEFAULT 1 CHECK(requires_approval IN (0,1)),
 last_note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mina_agent_tasks_status_priority ON mina_agent_tasks(status,priority,due_at);
CREATE INDEX IF NOT EXISTS idx_mina_agent_tasks_due ON mina_agent_tasks(due_at,status);
CREATE TABLE IF NOT EXISTS mina_agent_task_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, event TEXT NOT NULL,
 from_status TEXT, to_status TEXT, note TEXT, created_at INTEGER NOT NULL,
 FOREIGN KEY(task_id) REFERENCES mina_agent_tasks(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_mina_agent_task_events_task_time ON mina_agent_task_events(task_id,created_at);