CREATE TABLE IF NOT EXISTS mina_messaging_inbound_events (
  provider TEXT NOT NULL CHECK (provider IN ('whatsapp', 'telegram')),
  event_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed')),
  lease_until INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_mina_messaging_events_created
  ON mina_messaging_inbound_events(created_at);

CREATE TABLE IF NOT EXISTS mina_messaging_rate_limits (
  provider TEXT NOT NULL CHECK (provider IN ('whatsapp', 'telegram')),
  sender_id TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, sender_id, window_start)
);
CREATE INDEX IF NOT EXISTS idx_mina_messaging_rate_limits_updated
  ON mina_messaging_rate_limits(updated_at);
